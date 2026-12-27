// SPDX-License-Identifier: AGPL-3.0-or-later

import { encodePdfInspectorFrame } from "./inspector-frame.ts";
import { readPdfLayout } from "./layout.ts";
import { checkPdfSetProjection, type matchReviewedPdfSet } from "./limits.ts";
import {
  assertPdfRendererGeometry,
  readPdfDocumentGeometry,
} from "./page-geometry.ts";
import { isAdmittedPdfSourceSet } from "./source-admission.ts";
import { readPdfSourceOperators } from "./source-operators.ts";
import { PdfValueReader } from "./values.ts";

type ReviewedPlan = Parameters<typeof matchReviewedPdfSet>[1];

const claimedSets = new WeakSet<object>();

class PdfInspectorHandoffError extends Error {
  readonly code:
    | "invalid_pdf_inspector_handoff"
    | "processing_limit"
    | "processing_unavailable";

  constructor(code: PdfInspectorHandoffError["code"]) {
    super(code);
    this.name = "PdfInspectorHandoffError";
    this.code = code;
  }
}

function requireActive(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new PdfInspectorHandoffError("processing_unavailable");
  }
}

/** Open one ordered, single-use handoff for a completed standard PDF job. */
export function createPdfInspectorHandoff(
  admission: unknown,
  projection: unknown,
  review: ReviewedPlan,
  signal?: AbortSignal,
) {
  requireActive(signal);
  if (
    !isAdmittedPdfSourceSet(admission, review, signal) ||
    admission.mode !== "standard" ||
    claimedSets.has(admission)
  ) {
    throw new PdfInspectorHandoffError("invalid_pdf_inspector_handoff");
  }

  const { documents } = admission;
  const checked = checkPdfSetProjection(projection);
  if (
    !checked.success ||
    checked.set.mode !== "standard" ||
    checked.set.stage !== "input" ||
    checked.set.documents.length !== documents.length ||
    checked.set.documents.some((slot, index) => {
      const document = documents[index];
      return (
        slot.documentId !== document.documentId ||
        slot.documentVersionId !== document.documentVersionId ||
        slot.byteLength !== document.byteLength ||
        slot.pageCount !== document.pageCount
      );
    })
  ) {
    throw new PdfInspectorHandoffError("invalid_pdf_inspector_handoff");
  }

  claimedSets.add(admission);
  let next = 0;
  let working = false;
  let closed = false;

  return Object.freeze({
    async nextFrame(ordinal: number): Promise<Buffer> {
      try {
        requireActive(signal);
        if (closed || working || ordinal !== next || next >= documents.length) {
          throw new PdfInspectorHandoffError("invalid_pdf_inspector_handoff");
        }
        working = true;
        const document = documents[next];
        const bytes = await document.copyBytes();
        requireActive(signal);

        // Recheck the admitted immutable snapshot. T60 reruns the structure,
        // resource and stream gates with this same T39 layout and value reader.
        const reader = new PdfValueReader(bytes);
        const layout = readPdfLayout(reader);
        const geometry = readPdfDocumentGeometry(
          reader,
          layout,
          document.pageCount,
          document.geometry.pixels,
        );
        const source = await readPdfSourceOperators(reader, layout, { signal });
        requireActive(signal);
        if (
          closed ||
          geometry.pixels !== document.geometry.pixels ||
          geometry.pages.length !== document.pageCount ||
          source.pages.length !== document.pageCount
        ) {
          throw new PdfInspectorHandoffError("invalid_pdf_inspector_handoff");
        }
        for (const [index, page] of geometry.pages.entries()) {
          const admitted = document.geometry.pages[index];
          assertPdfRendererGeometry(admitted, page);
          const { page: boundPage } = source.pages[index];
          if (
            boundPage.objectNumber !== page.objectNumber ||
            boundPage.generation !== page.generation ||
            page.boxesInMillionths.media.some(
              (coordinate, axis) =>
                coordinate !== admitted.boxesInMillionths.media[axis],
            ) ||
            page.boxesInMillionths.crop.some(
              (coordinate, axis) =>
                coordinate !== admitted.boxesInMillionths.crop[axis],
            )
          ) {
            throw new PdfInspectorHandoffError("invalid_pdf_inspector_handoff");
          }
        }

        const frame = encodePdfInspectorFrame(
          bytes,
          layout,
          geometry.pages,
          source,
          ordinal,
          documents.length,
        );
        requireActive(signal);
        if (frame === undefined) {
          throw new PdfInspectorHandoffError("processing_limit");
        }
        next += 1;
        working = false;
        return frame;
      } catch (error) {
        closed = true;
        requireActive(signal);
        if (error instanceof PdfInspectorHandoffError) {
          throw error;
        }
        throw new PdfInspectorHandoffError("processing_unavailable");
      }
    },
  });
}
