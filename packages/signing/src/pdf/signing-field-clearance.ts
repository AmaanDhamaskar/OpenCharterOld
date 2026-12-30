// SPDX-License-Identifier: AGPL-3.0-or-later

import { boundedBytes, recordData } from "../sealed/browser-data.ts";
import { readPdfFieldSetForReview } from "./field-coordinates.ts";
import {
  isPdfJobAborted,
  readPdfDrawingCancellation,
} from "./job-cancellation.ts";
import { checkPdfRenderDimensions } from "./limits.ts";
import { readNormalizedPdfBackgroundsForReview } from "./normalized-freeze.ts";
import { pdfGeometryPixelsPerDocument } from "./page-geometry.ts";
import { readReopenedPdfBackgroundsForReview } from "./review-rendition-set.ts";
import { parseReviewRenditionBudget } from "./review-rendition.ts";
import { checkSigningMarkLayout } from "./signing-mark-stencils.ts";
import {
  decodeNormalizedRgb,
  PDF_FLATE_FIXED_WORKING_BYTES,
  PdfStreamError,
} from "./streams.ts";

type Lane = NonNullable<Parameters<typeof readPdfFieldSetForReview>[2]>;
type CheckedSet = NonNullable<ReturnType<typeof readPdfFieldSetForReview>>;
type Backgrounds = NonNullable<
  ReturnType<typeof readNormalizedPdfBackgroundsForReview>
>;
type Layout = Extract<
  ReturnType<typeof checkSigningMarkLayout>,
  { success: true }
>;
type Rect = Layout["fields"][number]["pixelBounds"];
type Budget = Extract<
  ReturnType<typeof parseReviewRenditionBudget>,
  { success: true }
>["data"];

type PageIdentity = Readonly<{
  mode: "standard" | "sealed";
  documentId: string;
  documentVersionId: string;
  documentSlot: number;
  pageNumber: number;
  pageObjectNumber: number;
  widthMillionths: number;
  heightMillionths: number;
  width: number;
  height: number;
  dpi: 144;
}>;
type RenderRequest = Readonly<{
  job: object;
  pdf: Blob;
  page: PageIdentity;
}>;

// The private adapter checks artifact and page identity in its renderer lane,
// then transfers a single owned top-down RGBA page and attests its request.
// In an owned job the adapter gets a private signal. It must settle on abort
// or its deadline and clear any buffers it has not transferred.
export type RenderUnmarkedSigningPage = (
  request: RenderRequest,
  signal: AbortSignal,
) => Promise<unknown>;

type ClearanceInput = Readonly<{
  normalized: unknown;
  review: unknown;
  budget: unknown;
  signal: AbortSignal;
  requireCurrent?: () => void;
}>;

type FailureCode =
  | "review_mismatch"
  | "processing_limit"
  | "processing_unavailable"
  | "background_not_white"
  | "render_mismatch";

class ClearanceError extends Error {
  readonly code: FailureCode;

  constructor(code: FailureCode) {
    super(code);
    this.code = code;
  }
}

const attempted = new WeakSet<Backgrounds>();
const cleared = new WeakSet<Backgrounds>();

function failure(code: FailureCode) {
  return Object.freeze({ success: false as const, code });
}

export function signingFieldClearanceScratchBytes(
  pixels: number,
  imageBytes: number,
) {
  return Math.max(
    2 * imageBytes,
    10 * pixels + imageBytes + PDF_FLATE_FIXED_WORKING_BYTES,
  );
}

function planPages(
  { normalized: { mode, documents } }: CheckedSet,
  backgrounds: Backgrounds,
  fields: Layout["fields"],
  budget: Budget,
  job: object,
) {
  const pages = documents.map((document, index) => {
    budget.remainingSetBytes -= document.byteLength;
    budget.remainingSetPages -= document.pageCount;
    const { pdf, images } = backgrounds[index];
    let documentPixels = 0;
    return document.pages.map((page, pageIndex) => {
      const dimensions = checkPdfRenderDimensions({
        width: page.pixelWidth,
        height: page.pixelHeight,
      });
      if (!dimensions.success) throw new ClearanceError("processing_limit");
      const { pixels, width, height } = dimensions;
      // Charge the exact RGB decode and the opaque unmarked render separately.
      budget.remainingSetPixels -= 2 * pixels;
      documentPixels += 2 * pixels;
      if (
        budget.remainingSetBytes < 0 ||
        budget.remainingSetPages < 0 ||
        budget.remainingSetPixels < 0 ||
        documentPixels > pdfGeometryPixelsPerDocument
      ) {
        throw new ClearanceError("processing_limit");
      }
      const request = Object.freeze({
        job,
        pdf,
        page: Object.freeze({
          mode,
          documentId: document.documentId,
          documentVersionId: document.documentVersionId,
          documentSlot: index + 1,
          pageNumber: pageIndex + 1,
          pageObjectNumber: page.objectNumber,
          widthMillionths: page.widthMillionths,
          heightMillionths: page.heightMillionths,
          width,
          height,
          dpi: 144 as const,
        }),
      });
      return {
        request,
        image: images[pageIndex],
        pixels,
        fields: [] as Rect[],
      };
    });
  });

  for (const field of fields) {
    pages[field.documentIndex][field.page - 1].fields.push(field.pixelBounds);
  }
  return pages.flat();
}

function requireWhite(
  bytes: Uint8Array,
  stride: number,
  width: number,
  fields: readonly Rect[],
) {
  // T16 rejects overlapping placements. T85 rounds inward, so the scan
  // visits each covered pixel at most once.
  for (const { left, top, right, bottom } of fields) {
    for (let row = top; row < bottom; row++) {
      const base = row * width;
      const start = stride * (base + left);
      const end = stride * (base + right);
      for (let offset = start; offset < end; offset++) {
        if (bytes[offset] !== 255) {
          throw new ClearanceError("background_not_white");
        }
      }
    }
  }
}

function takeRender(input: unknown, request: RenderRequest, length: number) {
  let rgba: Uint8Array<ArrayBuffer> | undefined;
  try {
    const data = recordData(input, 3);
    rgba = boundedBytes(data.rgba, length, length);
    if (rgba.byteOffset !== 0 || rgba.buffer.byteLength !== length) {
      rgba = undefined;
      throw new ClearanceError("render_mismatch");
    }
    const expected = Object.entries(request.page);
    const observed = recordData(data.observed, expected.length);
    if (
      data.request !== request ||
      data.observed === request.page ||
      expected.some(([key, value]) => observed[key] !== value) ||
      rgba.byteLength !== length
    ) {
      throw new ClearanceError("render_mismatch");
    }
    return rgba;
  } catch {
    if (rgba?.byteLength) rgba.fill(0);
    throw new ClearanceError("render_mismatch");
  }
}

export function readSigningFieldBackgrounds(
  normalized: unknown,
  review: unknown,
  signal: AbortSignal,
  lane: Lane,
) {
  if (lane !== "standard") {
    const fresh = readNormalizedPdfBackgroundsForReview(
      normalized,
      review,
      signal,
    );
    if (fresh) return fresh;
  }
  return readReopenedPdfBackgroundsForReview(
    normalized,
    review,
    lane === "standard" ? "standard" : "sealed",
    signal,
  );
}

/** Read clearance only within the exact originating background job. */
export function readSigningFieldClearance(
  { normalized, review, signal }: Omit<ClearanceInput, "budget">,
  lane: Lane,
) {
  if (!(signal instanceof AbortSignal) || isPdfJobAborted(signal)) {
    return undefined;
  }
  const backgrounds = readSigningFieldBackgrounds(
    normalized,
    review,
    signal,
    lane,
  );
  return backgrounds && !isPdfJobAborted(signal)
    ? cleared.has(backgrounds)
    : undefined;
}

/** Check every field on the exact fresh or browser-reopened background set. */
export function checkSigningFieldClearance(
  input: ClearanceInput,
  render: RenderUnmarkedSigningPage,
) {
  return checkClearance(input, render, "normalized-or-sealed");
}

export function checkStandardReopenedSigningFieldClearance(
  input: ClearanceInput,
  render: RenderUnmarkedSigningPage,
) {
  return checkClearance(input, render, "standard");
}

async function checkClearance(
  {
    normalized,
    review,
    budget,
    signal,
    requireCurrent: requireAttempt,
  }: ClearanceInput,
  render: RenderUnmarkedSigningPage,
  lane: Lane,
) {
  try {
    if (!(signal instanceof AbortSignal)) return failure("review_mismatch");
    if (isPdfJobAborted(signal)) return failure("processing_unavailable");
    requireAttempt?.();
    const renderSignal =
      readPdfDrawingCancellation(signal)?.renderSignal ?? signal;
    const backgrounds = readSigningFieldBackgrounds(
      normalized,
      review,
      signal,
      lane,
    );
    if (!backgrounds) {
      return failure("review_mismatch");
    }
    const layout = checkSigningMarkLayout(normalized, review, signal, lane);
    if (!layout.success) return layout;
    const checked = readPdfFieldSetForReview(normalized, review, lane);
    if (!checked) return failure("review_mismatch");
    const limits = parseReviewRenditionBudget(budget);
    if (!limits.success) return failure("processing_limit");
    const job = Object.freeze({});
    const pages = planPages(
      checked,
      backgrounds,
      layout.fields,
      limits.data,
      job,
    );

    function requireCurrent() {
      requireAttempt?.();
      if (isPdfJobAborted(signal)) {
        throw new ClearanceError("processing_unavailable");
      }
      const current = readSigningFieldBackgrounds(
        normalized,
        review,
        signal,
        lane,
      );
      if (isPdfJobAborted(signal)) {
        throw new ClearanceError("processing_unavailable");
      }
      if (current !== backgrounds) {
        throw new ClearanceError("review_mismatch");
      }
    }

    requireCurrent();
    if (attempted.has(backgrounds)) return failure("review_mismatch");
    attempted.add(backgrounds);
    for (const { request, image, pixels, fields } of pages) {
      requireCurrent();
      const { width } = request.page;
      const rgb = await decodeNormalizedRgb(
        image,
        pixels,
        signal,
        requireAttempt,
      );
      try {
        requireCurrent();
        requireWhite(rgb, 3, width, fields);
      } finally {
        rgb.fill(0);
      }

      requireCurrent();
      const observation = await render(request, renderSignal);
      const rgba = takeRender(observation, request, pixels * 4);
      try {
        requireCurrent();
        if (rgba.byteLength !== pixels * 4) {
          throw new ClearanceError("render_mismatch");
        }
        for (let offset = 3; offset < rgba.length; offset += 4) {
          if (rgba[offset] !== 255) throw new ClearanceError("render_mismatch");
        }
        requireWhite(rgba, 4, width, fields);
      } finally {
        if (rgba.byteLength) rgba.fill(0);
      }
    }
    requireCurrent();
    cleared.add(backgrounds);
    return Object.freeze({ success: true as const });
  } catch (error) {
    if (isPdfJobAborted(signal)) return failure("processing_unavailable");
    if (error instanceof ClearanceError) return failure(error.code);
    if (error instanceof PdfStreamError) {
      if (error.code === "pdf_stream_limit") return failure("processing_limit");
      if (error.code === "invalid_pdf_stream") {
        return failure("render_mismatch");
      }
    }
    return failure("processing_unavailable");
  }
}
