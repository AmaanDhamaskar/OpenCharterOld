// SPDX-License-Identifier: AGPL-3.0-or-later

import { pdfByteLength } from "./bytes.ts";
import { isPdfJobAborted } from "./job-cancellation.ts";
import { PdfLayoutError } from "./layout-syntax.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  PdfNormalizedProfileError,
  readNormalizedBackgroundProfile,
} from "./normalized-profile.ts";
import {
  PdfPageGeometryError,
  pdfGeometryPixelsPerSet,
} from "./page-geometry.ts";
import { PdfPageTreeError } from "./page-tree.ts";
import { checkPdfFlateLength, PdfStreamError } from "./streams.ts";
import { PdfValueError, PdfValueReader } from "./values.ts";

type Options = Readonly<{
  mode: "standard" | "sealed";
  remainingSetBytes?: number;
  remainingSetPages?: number;
  remainingSetPixels?: number;
  signal?: AbortSignal;
  expectedPageCount?: number;
  requireCurrent?: () => void;
}>;

type Failure =
  "verification_failed" | "processing_limit" | "processing_unavailable";

export class PdfNormalizedReopenError extends Error {
  readonly code: Failure;

  constructor(code: Failure) {
    super(code);
    this.name = "PdfNormalizedReopenError";
    this.code = code;
  }
}

function guard(signal?: AbortSignal) {
  if (isPdfJobAborted(signal)) {
    throw new PdfNormalizedReopenError("processing_unavailable");
  }
}

function within(value: number, maximum: number) {
  return Number.isSafeInteger(value) && value >= 0 && value <= maximum;
}

async function inspectNormalizedPdf<Result>(
  bytes: unknown,
  options: Options,
  consume: (
    reader: PdfValueReader,
    profile: ReturnType<typeof readNormalizedBackgroundProfile>,
    byteLength: number,
  ) => Result,
) {
  let signal: AbortSignal | undefined;
  let reader: PdfValueReader | undefined;
  try {
    const {
      mode,
      remainingSetBytes = pdfProcessingLimits.bytesPerSet,
      remainingSetPages = pdfProcessingLimits.pagesPerSet,
      remainingSetPixels = pdfGeometryPixelsPerSet,
      expectedPageCount,
      requireCurrent,
    } = options;
    signal = options.signal;
    guard(signal);
    requireCurrent?.();
    if (mode !== "standard" && mode !== "sealed") {
      throw new PdfNormalizedReopenError("verification_failed");
    }
    const byteLength = pdfByteLength(bytes);
    const artifactLimit =
      mode === "sealed"
        ? pdfProcessingLimits.sealedBytesPerArtifact
        : pdfProcessingLimits.standardBytesPerArtifact;
    if (byteLength === undefined || byteLength === 0) {
      throw new PdfNormalizedReopenError("verification_failed");
    }
    if (
      byteLength > artifactLimit ||
      byteLength > remainingSetBytes ||
      !within(remainingSetBytes, pdfProcessingLimits.bytesPerSet) ||
      !within(remainingSetPages, pdfProcessingLimits.pagesPerSet) ||
      !within(remainingSetPixels, pdfGeometryPixelsPerSet)
    ) {
      throw new PdfNormalizedReopenError("processing_limit");
    }

    // The reader copies the exact view before any asynchronous work.
    reader = new PdfValueReader(bytes);
    const profile = readNormalizedBackgroundProfile(
      reader,
      remainingSetPages,
      remainingSetPixels,
      expectedPageCount === undefined ? undefined : 3 + 3 * expectedPageCount,
    );
    const { pages } = profile;
    if (expectedPageCount !== undefined && pages.length !== expectedPageCount) {
      throw new PdfNormalizedReopenError("verification_failed");
    }

    // T29 caps all encoded input. T48 charges every page's expected
    // expansion against the document and remaining set before inflation.
    for (const { geometry, image } of pages) {
      guard(signal);
      requireCurrent?.();
      await checkPdfFlateLength(
        reader,
        image,
        3 * geometry.pixels,
        signal,
        requireCurrent,
      );
      requireCurrent?.();
      if (signal) {
        // Even a small compressed page can consume substantial decoder work.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }

    guard(signal);
    requireCurrent?.();
    return consume(reader, profile, byteLength);
  } catch (error) {
    guard(signal);
    if (error instanceof PdfNormalizedReopenError) {
      throw error;
    }
    if (
      error instanceof PdfLayoutError ||
      error instanceof PdfValueError ||
      error instanceof PdfPageTreeError ||
      error instanceof PdfPageGeometryError ||
      error instanceof PdfStreamError
    ) {
      throw new PdfNormalizedReopenError(
        error.code === "processing_unavailable"
          ? error.code
          : error.code.endsWith("_limit")
            ? "processing_limit"
            : "verification_failed",
      );
    }
    throw new PdfNormalizedReopenError(
      error instanceof PdfNormalizedProfileError
        ? "verification_failed"
        : "processing_unavailable",
    );
  } finally {
    reader?.clearPdfBytes();
  }
}

/** Measure one persisted PDF inside the authorized, isolated processing lane. */
export function reopenNormalizedPdf(bytes: unknown, options: Options) {
  return inspectNormalizedPdf(bytes, options, (reader, { pages, pixels }) => {
    const pdf = reader.copyPdfBlob();
    return Object.freeze({
      pdf,
      byteLength: pdf.size,
      pixels,
      pageCount: pages.length,
      pages: Object.freeze(
        pages.map(({ geometry, image, drawing }) => {
          const [, , widthMillionths, heightMillionths] =
            geometry.boxesInMillionths.media;
          return Object.freeze({
            objectNumber: geometry.objectNumber,
            widthMillionths,
            heightMillionths,
            widthPoints: geometry.widthPoints,
            heightPoints: geometry.heightPoints,
            pixelWidth: geometry.pixelWidth,
            pixelHeight: geometry.pixelHeight,
            rgbByteLength: 3 * geometry.pixels,
            image: Object.freeze({
              objectNumber: image.objectNumber,
              bytes: Object.freeze(pdf.slice(image.start, image.end)),
            }),
            drawing: Object.freeze({
              objectNumber: drawing.objectNumber,
              bytes: Object.freeze(pdf.slice(drawing.start, drawing.end)),
            }),
          });
        }),
      ),
    });
  });
}

/** Verify the same normalized profile without retaining a copy of the PDF. */
export function measureNormalizedPdf(bytes: unknown, options: Options) {
  return inspectNormalizedPdf(
    bytes,
    options,
    (_reader, { pages, pixels }, byteLength) => ({
      byteLength,
      pixels,
      pages: pages.map(({ geometry }) => ({
        objectNumber: geometry.objectNumber,
        widthMillionths: geometry.boxesInMillionths.media[2],
        heightMillionths: geometry.boxesInMillionths.media[3],
        widthPoints: geometry.widthPoints,
        heightPoints: geometry.heightPoints,
        pixelWidth: geometry.pixelWidth,
        pixelHeight: geometry.pixelHeight,
      })),
    }),
  );
}
