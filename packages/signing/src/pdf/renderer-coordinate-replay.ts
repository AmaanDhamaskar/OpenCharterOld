// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { readPdfLayout } from "./layout.ts";
import type { matchReviewedPdfSet } from "./limits.ts";
import {
  readPdfDocumentGeometry,
  type PdfPageGeometry,
} from "./page-geometry.ts";
import {
  checkPdfRendererFacts,
  snapshotPdfRendererFactsFrame,
} from "./renderer-facts.ts";
import { isAdmittedPdfSourceSet } from "./source-admission.ts";
import { PdfValueReader } from "./values.ts";

const unavailable = Object.freeze({
  success: false as const,
  code: "processing_unavailable" as const,
});

type ReviewedPlan = Parameters<typeof matchReviewedPdfSet>[1];
type TrustedDocument = Parameters<
  typeof checkPdfRendererFacts
>[1]["documents"][number];
type Box = PdfPageGeometry["viewBox"];
type DocumentGeometry = ReturnType<typeof readPdfDocumentGeometry>;
type BoxBits = readonly [bigint, bigint, bigint, bigint];

// T48 establishes a whole magnitude <= 32768 and at most six significant
// fractional places. T38 caps the full token at 64 bytes. Every whole digit
// operation in the native lexer is therefore exact in this profile.
function replayDecimal(token: string): number {
  const negative = token.startsWith("-");
  const [whole, fraction] = token.replace(/^[+-]/, "").split(".");
  const integer = Number(whole);
  if (fraction === undefined) {
    // A native integer zero converts to positive zero even when spelled -0.
    return negative && integer !== 0 ? -integer : integer;
  }

  // The pinned lexer rounds each operation to binary64. In particular, the
  // product and addition have separate rounding points in this profile.
  let magnitude = integer;
  let place = 0.1;
  for (const digit of fraction) {
    const term = place * Number(digit);
    magnitude += term;
    place *= 0.1;
  }
  return negative ? -magnitude : magnitude;
}

function replayBox(tokens: readonly [string, string, string, string]): Box {
  const [left, bottom, right, top] = tokens;
  return [
    replayDecimal(left),
    replayDecimal(bottom),
    replayDecimal(right),
    replayDecimal(top),
  ];
}

function clamp(endpoint: number, lower: number, upper: number): number {
  // Equality retains the crop endpoint, including its zero sign.
  if (endpoint < lower) {
    return lower;
  }
  return endpoint > upper ? upper : endpoint;
}

function selectAxis(
  mediaLower: number,
  mediaUpper: number,
  cropLower: number,
  cropUpper: number,
): readonly [number, number] {
  if (cropUpper - cropLower > mediaUpper - mediaLower) {
    return [mediaLower, mediaUpper];
  }
  return [
    clamp(cropLower, mediaLower, mediaUpper),
    clamp(cropUpper, mediaLower, mediaUpper),
  ];
}

function selectCrop(media: Box, crop: Box): Box {
  const [left, right] = selectAxis(media[0], media[2], crop[0], crop[2]);
  const [bottom, top] = selectAxis(media[1], media[3], crop[1], crop[3]);
  return [left, bottom, right, top];
}

function matchesCoordinates(left: readonly number[], right: readonly number[]) {
  return (
    left.length === right.length &&
    left.every((value, index) => Object.is(value, right[index]))
  );
}

function matchesGeometry(page: PdfPageGeometry, admitted: PdfPageGeometry) {
  const boxes = page.boxesInMillionths;
  const expected = admitted.boxesInMillionths;
  return (
    page.objectNumber === admitted.objectNumber &&
    page.generation === admitted.generation &&
    page.rotation === admitted.rotation &&
    page.widthPoints === admitted.widthPoints &&
    page.heightPoints === admitted.heightPoints &&
    page.pixelWidth === admitted.pixelWidth &&
    page.pixelHeight === admitted.pixelHeight &&
    page.pixels === admitted.pixels &&
    matchesCoordinates(page.viewBox, admitted.viewBox) &&
    matchesCoordinates(page.toUpright, admitted.toUpright) &&
    matchesCoordinates(boxes.media, expected.media) &&
    matchesCoordinates(boxes.crop, expected.crop) &&
    matchesCoordinates(boxes.view, expected.view)
  );
}

/** Replay the selected T48 spans using a single bounded reader and tree walk. */
export function replayPdfDocumentCoordinates(
  reader: PdfValueReader,
  admitted: DocumentGeometry,
) {
  try {
    const word = new DataView(new ArrayBuffer(8));
    function bits(endpoint: number) {
      word.setFloat64(0, endpoint);
      return word.getBigUint64(0);
    }
    function rectangleBits(box: Box): BoxBits {
      const [left, bottom, right, top] = box;
      return Object.freeze([bits(left), bits(bottom), bits(right), bits(top)]);
    }

    const pages: Readonly<{ mediaBits: BoxBits; cropBits: BoxBits }>[] = [];
    const geometry = readPdfDocumentGeometry(
      reader,
      readPdfLayout(reader),
      admitted.pages.length,
      admitted.pixels,
      (page, tokens) => {
        const prior = admitted.pages[pages.length];
        if (!prior || !matchesGeometry(page, prior)) {
          throw new Error("processing_unavailable");
        }
        const media = replayBox(tokens.media);
        const crop = selectCrop(media, replayBox(tokens.crop));
        pages.push(
          Object.freeze({
            mediaBits: rectangleBits(media),
            cropBits: rectangleBits(crop),
          }),
        );
      },
    );
    if (
      geometry.pages.length !== admitted.pages.length ||
      geometry.pixels !== admitted.pixels
    ) {
      return unavailable;
    }
    return Object.freeze({
      success: true as const,
      pages: Object.freeze(pages),
    });
  } catch {
    return unavailable;
  }
}

/** Check selected box bits against the complete admitted standard PDF job. */
export async function checkPdfRendererCoordinates(
  frame: unknown,
  profileSha256: string,
  admission: unknown,
  review: ReviewedPlan,
  signal?: AbortSignal,
): Promise<ReturnType<typeof checkPdfRendererFacts>> {
  try {
    if (
      signal?.aborted ||
      !isAdmittedPdfSourceSet(admission, review, signal) ||
      admission.mode !== "standard"
    ) {
      return unavailable;
    }

    const frameBytes = snapshotPdfRendererFactsFrame(
      frame,
      admission.documents.length,
      admission.totalPages,
    );
    if (!frameBytes) {
      return unavailable;
    }

    const documents: TrustedDocument[] = [];
    const expectedBoxes = [];
    for (const document of admission.documents) {
      const bytes = await document.copyBytes();
      if (signal?.aborted) {
        return unavailable;
      }
      const replay = replayPdfDocumentCoordinates(
        new PdfValueReader(bytes),
        document.geometry,
      );
      if (!replay.success) {
        return unavailable;
      }

      documents.push({
        documentId: document.documentId,
        documentVersionId: document.documentVersionId,
        sourceSha256: createHash("sha256").update(bytes).digest("hex"),
        pages: document.geometry.pages,
      });
      expectedBoxes.push(replay.pages);
    }

    // Treat the frame as observations only. T127 ties its records, exact
    // millionths and other bounded facts to these same ordered snapshots.
    const facts = checkPdfRendererFacts(frameBytes, {
      profileSha256,
      projection: {
        mode: "standard",
        stage: "input",
        documents: admission.documents.map(
          ({ documentId, documentVersionId, byteLength, pageCount }) => ({
            documentId,
            documentVersionId,
            byteLength,
            pageCount,
          }),
        ),
      },
      documents,
    });
    if (
      !facts.success ||
      signal?.aborted ||
      !isAdmittedPdfSourceSet(admission, review, signal)
    ) {
      return unavailable;
    }
    for (const [slot, document] of facts.documents.entries()) {
      for (const [index, page] of document.pages.entries()) {
        const expected = expectedBoxes[slot][index];
        if (
          page.mediaBits.some(
            (value, axis) => value !== expected.mediaBits[axis],
          ) ||
          page.cropBits.some((value, axis) => value !== expected.cropBits[axis])
        ) {
          return unavailable;
        }
      }
    }
    return facts;
  } catch {
    return unavailable;
  }
}
