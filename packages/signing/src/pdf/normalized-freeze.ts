// SPDX-License-Identifier: AGPL-3.0-or-later

import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { checkDocumentGrants } from "../document-grants.ts";
import type { validateFieldSubmission } from "../field-submissions.ts";
import { isPdfJobAborted } from "./job-cancellation.ts";
import { PDF_LAYOUT_MAX_XREF_ENTRIES } from "./layout.ts";
import { PdfLayoutError } from "./layout-syntax.ts";
import { matchReviewedPdfSet, pdfProcessingLimits } from "./limits.ts";
import {
  buildPdfBackground,
  PdfBackgroundError,
  type OpenPdfRaster,
} from "./normalized-background.ts";
import {
  PdfNormalizedProfileError,
  readNormalizedPdfProfile,
} from "./normalized-profile.ts";
import {
  PdfPageGeometryError,
  pdfGeometryPixelsPerSet,
} from "./page-geometry.ts";
import { PdfPageTreeError } from "./page-tree.ts";
import {
  isAdmittedPdfSourceSet,
  readAdmittedPdfReview,
} from "./source-admission.ts";
import { PdfValueError, PdfValueReader } from "./values.ts";

type Writer = Parameters<typeof buildPdfBackground>[0] &
  Pick<typeof CantooPdfLib, "PDFWriter" | "defaultDocumentSnapshot">;
type Background = Awaited<ReturnType<typeof buildPdfBackground>>;
type ReviewScope = Readonly<
  Omit<Parameters<typeof validateFieldSubmission>[0], "plan">
>;
type Input = Readonly<{
  sourceSet: unknown;
  review: Parameters<typeof isAdmittedPdfSourceSet>[1];
  reviewScope?: ReviewScope;
  signal?: AbortSignal;
}>;

export class PdfNormalizedSetError extends Error {
  readonly code: PdfBackgroundError["code"] | "verification_failed";

  constructor(code: PdfNormalizedSetError["code"]) {
    super(code);
    this.name = "PdfNormalizedSetError";
    this.code = code;
  }
}

const consumedContexts = new WeakSet<CantooPdfLib.PDFContext>();

const frozenJobs = new WeakMap<
  object,
  {
    review: Input["review"];
    reviewState: string;
    reviewScope: Input["reviewScope"];
    signal?: AbortSignal;
    backgrounds: readonly Readonly<{
      pdf: Blob;
      images: readonly Blob[];
      drawings: readonly Blob[];
    }>[];
  }
>();

/** Bind field mapping to the exact measured set and original checked review. */
export function readNormalizedPdfSetForReview(
  input: unknown,
  review: unknown,
):
  | {
      normalized: Awaited<ReturnType<typeof freezeNormalizedPdfSet>>;
      review: Input["review"];
      reviewScope: Input["reviewScope"];
    }
  | undefined {
  const job =
    input !== null && typeof input === "object"
      ? frozenJobs.get(input)
      : undefined;
  if (!job || job.review !== review || isPdfJobAborted(job.signal)) {
    return undefined;
  }
  const checked = checkDocumentGrants(review);
  if (
    !checked.success ||
    isPdfJobAborted(job.signal) ||
    job.reviewState !== JSON.stringify(checked.review)
  ) {
    return undefined;
  }
  return {
    normalized: input as Awaited<ReturnType<typeof freezeNormalizedPdfSet>>,
    review: checked.review,
    reviewScope: job.reviewScope,
  };
}

/** Resolve exact background bytes only inside their originating private job. */
export function readNormalizedPdfBackgroundsForReview(
  input: unknown,
  review: unknown,
  signal: AbortSignal,
) {
  const checked = readNormalizedPdfSetForReview(input, review);
  if (!checked?.reviewScope) return undefined;
  const binding = frozenJobs.get(checked.normalized);
  return binding && binding.signal === signal ? binding.backgrounds : undefined;
}

function active(signal?: AbortSignal) {
  if (isPdfJobAborted(signal)) {
    throw new PdfNormalizedSetError("processing_unavailable");
  }
}

function requireFreshContext(
  document: CantooPdfLib.PDFDocument,
  pageCount: number,
) {
  const { context } = document;
  if (consumedContexts.has(context)) {
    throw new PdfNormalizedSetError("invalid_document");
  }
  consumedContexts.add(context);
  if (context.largestObjectNumber + 1 > PDF_LAYOUT_MAX_XREF_ENTRIES) {
    throw new PdfNormalizedSetError("processing_limit");
  }
  if (
    context.pdfFileDetails.originalBytes ||
    context.snapshot ||
    context.security ||
    context.trailerInfo.Encrypt ||
    document.isEncrypted ||
    context.largestObjectNumber !== 2 + 3 * pageCount ||
    context.enumerateIndirectObjects().length !== context.largestObjectNumber
  ) {
    throw new PdfNormalizedSetError("invalid_document");
  }
  return context;
}

async function freezeBackground(
  writer: Writer,
  background: Background,
  sourcePages: Parameters<typeof readNormalizedPdfProfile>[1],
  budget: Readonly<{ bytes: number; pages: number; pixels: number }>,
  signal?: AbortSignal,
) {
  const { document, encodedBytes, pageCount, writtenPages } = background;
  if (pageCount !== sourcePages.length || writtenPages.length !== pageCount) {
    throw new PdfNormalizedSetError("invalid_document");
  }
  if (pageCount > budget.pages || encodedBytes >= budget.bytes) {
    throw new PdfNormalizedSetError("processing_limit");
  }
  const context = requireFreshContext(document, pageCount);
  // Hold independent stream bytes so writer changes during save cannot affect
  // the comparison. T83 has already charged their combined encoded length.
  const expected = writtenPages.map((page) => ({
    ...page,
    image: new Uint8Array(page.image),
    drawing: new Uint8Array(page.drawing),
  }));

  let checkedLength = 0;
  class BoundedWriter extends writer.PDFWriter {
    constructor() {
      super(context, Number.MAX_SAFE_INTEGER, writer.defaultDocumentSnapshot);
    }

    protected override async computeBufferSize(incremental: boolean) {
      active(signal);
      if (incremental) {
        throw new PdfNormalizedSetError("invalid_document");
      }
      const serialization = await super.computeBufferSize(incremental);
      active(signal);
      if (
        !Number.isSafeInteger(serialization.size) ||
        serialization.size <= encodedBytes ||
        serialization.indirectObjects.length !== 2 + 3 * pageCount
      ) {
        throw new PdfNormalizedSetError("verification_failed");
      }
      if (serialization.size > budget.bytes) {
        throw new PdfNormalizedSetError("processing_limit");
      }
      checkedLength = serialization.size;
      return serialization;
    }
  }

  let bytes: Uint8Array<ArrayBuffer> | undefined;
  try {
    // The pinned classic writer allocates only after the size hook succeeds.
    bytes = await new BoundedWriter().serializeToBuffer();
    active(signal);
    if (
      bytes.byteLength > budget.bytes ||
      checkedLength === 0 ||
      bytes.byteLength !== checkedLength
    ) {
      throw new PdfNormalizedSetError(
        bytes.byteLength > budget.bytes
          ? "processing_limit"
          : "verification_failed",
      );
    }
    const reader = new PdfValueReader(bytes);
    const { pages, imageSpans, drawingSpans, pixels } =
      readNormalizedPdfProfile(
        reader,
        sourcePages,
        expected,
        budget.pages,
        budget.pixels,
      );
    const pdf = Object.freeze(new Blob([bytes], { type: "application/pdf" }));
    if (pdf.size !== reader.byteLength) {
      throw new PdfNormalizedSetError("verification_failed");
    }
    active(signal);
    const images = imageSpans.map(({ start, end }) =>
      Object.freeze(pdf.slice(start, end)),
    );
    return {
      pdf,
      pixels,
      images: Object.freeze(images),
      drawings: Object.freeze(
        drawingSpans.map(({ start, end }) =>
          Object.freeze(pdf.slice(start, end)),
        ),
      ),
      pages: Object.freeze(
        pages.map((page) => {
          const [, , widthMillionths, heightMillionths] =
            page.boxesInMillionths.view;
          return Object.freeze({
            objectNumber: page.objectNumber,
            widthMillionths,
            heightMillionths,
            widthPoints: page.widthPoints,
            heightPoints: page.heightPoints,
            pixelWidth: page.pixelWidth,
            pixelHeight: page.pixelHeight,
          });
        }),
      ),
    };
  } finally {
    bytes?.fill(0);
    for (const page of expected) {
      page.image.fill(0);
      page.drawing.fill(0);
    }
  }
}

/**
 * Freeze only a complete normalized set inside the private PDF job.
 * The private caller supplies the independently authenticated review scope.
 */
export async function freezeNormalizedPdfSet(
  writer: Writer,
  { sourceSet, review, reviewScope, signal }: Input,
  openRaster: OpenPdfRaster,
) {
  try {
    active(signal);
    if (!isAdmittedPdfSourceSet(sourceSet, review, signal)) {
      throw new PdfNormalizedSetError("invalid_document");
    }
    // Capture the scope as private scalar data before raster work can yield.
    const boundReviewScope =
      reviewScope === undefined
        ? undefined
        : Object.freeze({
            companyId: reviewScope.companyId,
            envelopeId: reviewScope.envelopeId,
            reviewRevisionId: reviewScope.reviewRevisionId,
          });
    const { mode } = sourceSet;
    const artifactLimit =
      mode === "sealed"
        ? pdfProcessingLimits.sealedBytesPerArtifact
        : pdfProcessingLimits.standardBytesPerArtifact;
    let remainingBytes = pdfProcessingLimits.bytesPerSet;
    let remainingPages = pdfProcessingLimits.pagesPerSet;
    let remainingPixels = pdfGeometryPixelsPerSet;
    const documents = [];
    const backgrounds = [];
    for (const [documentIndex, source] of sourceSet.documents.entries()) {
      active(signal);
      const budget = {
        bytes: Math.min(remainingBytes, artifactLimit),
        pages: remainingPages,
        pixels: remainingPixels,
      };
      const background = await buildPdfBackground(
        writer,
        {
          sourceSet,
          review,
          documentIndex,
          remainingSetPages: budget.pages,
          remainingSetPixels: budget.pixels,
          remainingSetBytes: budget.bytes,
          signal,
        },
        openRaster,
      );
      active(signal);
      const { pdf, pages, pixels, images, drawings } = await freezeBackground(
        writer,
        background,
        source.geometry.pages,
        budget,
        signal,
      );
      const { documentId, documentVersionId } = source;
      documents.push(
        Object.freeze({
          documentId,
          documentVersionId,
          byteLength: pdf.size,
          pageCount: pages.length,
          pages,
          pdf,
        }),
      );
      backgrounds.push(Object.freeze({ pdf, images, drawings }));
      remainingBytes -= pdf.size;
      remainingPages -= pages.length;
      remainingPixels -= pixels;
    }

    active(signal);
    const checkedReview = readAdmittedPdfReview(sourceSet, review, signal);
    if (!checkedReview) {
      throw new PdfNormalizedSetError("invalid_document");
    }
    active(signal);
    const checked = matchReviewedPdfSet(
      {
        mode,
        stage: "normalized",
        documents: documents.map(
          ({ documentId, documentVersionId, byteLength, pageCount }) => ({
            documentId,
            documentVersionId,
            byteLength,
            pageCount,
          }),
        ),
      },
      checkedReview,
    );
    if (!checked.success) {
      throw new PdfNormalizedSetError(
        checked.code === "processing_limit"
          ? "processing_limit"
          : "verification_failed",
      );
    }
    const normalized = Object.freeze({
      mode,
      stage: "normalized" as const,
      documents: Object.freeze(documents),
      totalBytes: checked.totalBytes,
      totalPages: checked.totalPages,
    });
    frozenJobs.set(normalized, {
      review,
      reviewState: JSON.stringify(checkedReview),
      reviewScope: boundReviewScope,
      signal,
      backgrounds: Object.freeze(backgrounds),
    });
    return normalized;
  } catch (error) {
    active(signal);
    if (error instanceof PdfNormalizedSetError) {
      throw error;
    }
    if (error instanceof PdfBackgroundError) {
      throw new PdfNormalizedSetError(error.code);
    }
    if (
      error instanceof PdfLayoutError ||
      error instanceof PdfValueError ||
      error instanceof PdfPageTreeError ||
      error instanceof PdfPageGeometryError
    ) {
      throw new PdfNormalizedSetError(
        error.code.endsWith("_limit")
          ? "processing_limit"
          : "verification_failed",
      );
    }
    if (error instanceof PdfNormalizedProfileError) {
      throw new PdfNormalizedSetError("verification_failed");
    }
    throw new PdfNormalizedSetError("processing_unavailable");
  }
}
