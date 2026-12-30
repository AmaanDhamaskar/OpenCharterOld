// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { recordData } from "../sealed/browser-data.ts";
import { readPdfFieldSetForReview } from "./field-coordinates.ts";
import { readPdfDrawingCancellation } from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  pdfGeometryPixelsPerDocument,
  pdfGeometryPixelsPerSet,
  type PdfPageGeometry,
} from "./page-geometry.ts";
import { readSigningFieldClearance } from "./signing-field-clearance.ts";
import {
  matchesSigningMarkPixels,
  measureSigningMarkPixels,
  previewRenderSettings,
  takeSigningMarkRender,
  type Mark,
  type Rect,
  type SigningMarkRenderRequest,
} from "./signing-mark-pixel-proof.ts";
import {
  buildSigningMarkStencils,
  buildStandardReopenedSigningMarkStencils,
  checkSigningMarkLayout,
} from "./signing-mark-stencils.ts";
import { readCheckedSigningMarkPreview } from "./signing-mark-writer.ts";

type PreviewPair = NonNullable<
  ReturnType<typeof readCheckedSigningMarkPreview>
>;
type StandardPair = Omit<PreviewPair, "binding" | "mode" | "lane"> &
  Readonly<{
    mode: "standard";
    lane: "standard";
    binding: Pick<PreviewPair["binding"], "normalized" | "review" | "signal">;
    stencils: readonly Mark[];
    retainedWorkingBytes: number;
  }>;
type Pair = PreviewPair | StandardPair;
type Layout = Extract<
  ReturnType<typeof checkSigningMarkLayout>,
  { success: true }
>;
type Geometry = Omit<Mark, "bytes">;
type PixelEvidence = Awaited<ReturnType<typeof measureSigningMarkPixels>>;
type SlotEvidence = Readonly<{
  documentSlot: number;
  documentId: string;
  documentVersionId: string;
  mode: Pair["mode"];
  pages: readonly Readonly<PixelEvidence & { geometry: PdfPageGeometry }>[];
}>;

type Render = (
  request: SigningMarkRenderRequest,
  signal: AbortSignal,
) => Promise<unknown>;

type Options = Readonly<{
  budget: unknown;
  deadline: number;
  runtime: object;
  render: Render;
  requireCurrent?: () => void;
}>;

type FailureCode =
  | "processing_limit"
  | "processing_unavailable"
  | "render_mismatch"
  | "review_mismatch";

class PixelCheckError extends Error {
  readonly code: FailureCode;

  constructor(code: FailureCode) {
    super(code);
    this.code = code;
  }
}

const maxSlotMilliseconds = 20_000;
const maxWorkingBytes = 256 * 1024 * 1024;
const budgetSchema = z.strictObject({
  remainingSetPages: z
    .int()
    .nonnegative()
    .max(2 * pdfProcessingLimits.pagesPerSet),
  remainingSetPixels: z.int().nonnegative().max(pdfGeometryPixelsPerSet),
  remainingWorkingBytes: z.int().nonnegative().max(maxWorkingBytes),
});

const checkedSlots = new WeakMap<
  object,
  (
    runtime: object,
    take?: boolean,
  ) => Readonly<{ facts: SlotEvidence; pdf?: Blob }> | undefined
>();

function failure(code: FailureCode) {
  return Object.freeze({ success: false as const, code });
}

function fitsBuffers(
  pages: Pair["markedPages"],
  marks: readonly Geometry[],
  remainingWorkingBytes: number,
  slot: number,
) {
  let maskBytes = 0;
  let digestInputs = pages.reduce((total, { pixels }) => total + 8 * pixels, 0);
  const largestFootprint = pages.map(() => 0);
  for (const mark of marks) {
    maskBytes += mark.rowBytes * mark.height;
    if (mark.documentIndex === slot - 1) {
      const index = mark.page - 1;
      const footprint = 4 * mark.width * mark.height;
      digestInputs += footprint;
      largestFootprint[index] = Math.max(largestFootprint[index], footprint);
    }
  }
  return pages.every(({ pixels }, index) => {
    const rgba = 4 * pixels;
    // Native digest input lifetimes can overlap after promise continuations.
    // Reserve both full-surface inputs for every page and all mark inputs.
    // Only one pair and one footprint can be owned at a time in JavaScript.
    const scratch = Math.max(
      Math.ceil(pixels / 8),
      rgba,
      largestFootprint[index],
    );
    return (
      maskBytes + digestInputs + 2 * rgba + scratch <= remainingWorkingBytes
    );
  });
}

function buildPagePlans(
  { documentSlot, markedPages }: Pair,
  fields: Layout["fields"],
  stencils: readonly Mark[],
) {
  const plans = markedPages.map(() => ({
    fields: [] as Rect[],
    marks: [] as Mark[],
  }));
  for (const field of fields) {
    if (field.documentIndex === documentSlot - 1) {
      plans[field.page - 1].fields.push(field.pixelBounds);
    }
  }
  for (const mark of stencils) {
    if (mark.documentIndex === documentSlot - 1) {
      plans[mark.page - 1].marks.push(mark);
    }
  }
  return plans;
}

/** Consume the exact T202 pair privately and check its complete authorized slot. */
export async function checkSigningMarkPixels(
  checked: object,
  options: Options,
) {
  const pair = readCheckedSigningMarkPreview(checked);
  if (!pair) return failure("review_mismatch");
  return checkOwnedSigningMarkPixels(pair, options);
}

/** Check an independently authenticated complete standard projection. */
export function checkStandardSigningMarkPixels(
  pair: StandardPair,
  options: Options,
) {
  return checkOwnedSigningMarkPixels(pair, options);
}

async function checkOwnedSigningMarkPixels(pair: Pair, options: Options) {
  const { binding, lane, documentSlot, documentId, documentVersionId, mode } =
    pair;
  const owner = readPdfDrawingCancellation(binding.signal);
  if (!owner || owner.isRevoked()) return failure("processing_unavailable");

  let deadline = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let evidence: SlotEvidence | undefined;
  let displayPdf: Blob | undefined;
  const owned = new Set<Uint8Array<ArrayBuffer>>();
  const pages: SlotEvidence["pages"][number][] = [];

  function clearOwned() {
    for (const bytes of owned) bytes.fill(0);
    owned.clear();
  }

  function clear() {
    clearTimeout(timer);
    clearOwned();
    pages.length = 0;
    evidence = undefined;
    displayPdf = undefined;
  }

  function isLive() {
    try {
      options.requireCurrent?.();
      return !owner?.isRevoked() && performance.now() < deadline;
    } catch {
      return false;
    }
  }

  function requireLive() {
    if (!isLive()) throw new PixelCheckError("processing_unavailable");
  }

  owner.workSignal.addEventListener("abort", clear, { once: true });
  try {
    const { budget, deadline: outerDeadline, runtime, render } = options;
    if (
      !Number.isFinite(outerDeadline) ||
      !runtime ||
      typeof runtime !== "object" ||
      typeof render !== "function"
    ) {
      return failure("processing_unavailable");
    }
    deadline = Math.min(outerDeadline, performance.now() + maxSlotMilliseconds);
    requireLive();
    timer = setTimeout(owner.revoke, Math.ceil(deadline - performance.now()));

    const limits = budgetSchema.safeParse(recordData(budget, 3));
    if (!limits.success) return failure("processing_limit");
    const { remainingSetPages, remainingSetPixels, remainingWorkingBytes } =
      limits.data;
    const usedPixels =
      2 * pair.markedPages.reduce((total, { pixels }) => total + pixels, 0);
    if (
      ("stencils" in pair
        ? 2 * pair.pageCount > remainingSetPages
        : pair.pageCount > remainingSetPages ||
          remainingSetPages > pdfProcessingLimits.pagesPerSet) ||
      usedPixels > Math.min(remainingSetPixels, pdfGeometryPixelsPerDocument)
    ) {
      return failure("processing_limit");
    }

    const checkedSet = readPdfFieldSetForReview(
      binding.normalized,
      binding.review,
      lane,
    );
    const document = checkedSet?.normalized.documents[documentSlot - 1];
    const layout = checkSigningMarkLayout(
      binding.normalized,
      binding.review,
      binding.signal,
      lane,
    );
    requireLive();
    if (
      !document ||
      !layout.success ||
      readSigningFieldClearance(binding, lane) !== true
    ) {
      return failure("review_mismatch");
    }

    function preflight(geometry: readonly Geometry[]) {
      return fitsBuffers(
        pair.markedPages,
        geometry,
        remainingWorkingBytes -
          ("retainedWorkingBytes" in pair ? pair.retainedWorkingBytes : 0),
        documentSlot,
      );
    }

    let stencils: readonly Mark[];
    if ("stencils" in pair) {
      // T220 already rebuilt every stencil from the independently opened
      // submissions. Reuse those same masks for both structural and pixel checks.
      stencils = pair.stencils;
      if (!preflight(stencils)) return failure("processing_limit");
    } else {
      // Derive the trusted preview stencils independently of the writer.
      const build =
        lane === "standard"
          ? buildStandardReopenedSigningMarkStencils
          : buildSigningMarkStencils;
      let buffersFit = true;
      const marks = build(pair.binding, (geometry) => {
        buffersFit = preflight(geometry);
        return buffersFit;
      });
      if (!marks.success) {
        return failure(buffersFit ? "review_mismatch" : "processing_limit");
      }
      stencils = marks.stencils;
    }
    for (const { bytes } of stencils) owned.add(bytes);

    const plans = buildPagePlans(pair, layout.fields, stencils);
    const job = Object.freeze({});
    for (const [index, geometry] of pair.markedPages.entries()) {
      requireLive();
      const backgroundPage = document.pages[index];
      const { fields, marks: pageMarks } = plans[index];
      const request = Object.freeze({
        job,
        runtime,
        mode,
        documentSlot,
        documentId,
        documentVersionId,
        pageNumber: index + 1,
        widthMillionths: backgroundPage.widthMillionths,
        heightMillionths: backgroundPage.heightMillionths,
        width: geometry.pixelWidth,
        height: geometry.pixelHeight,
        settings: previewRenderSettings,
        background: Object.freeze({
          role: "background" as const,
          pdf: pair.background,
          pageObjectNumber: backgroundPage.objectNumber,
        }),
        marked: Object.freeze({
          role: "marked" as const,
          pdf: pair.pdf,
          pageObjectNumber: geometry.objectNumber,
        }),
      });
      const observation = await render(request, owner.renderSignal);
      const pixels = takeSigningMarkRender(observation, request, owned, isLive);
      requireLive();
      if (!pixels) return failure("render_mismatch");
      const { background, marked } = pixels;
      try {
        if (
          !matchesSigningMarkPixels(
            request.width,
            background,
            marked,
            fields,
            pageMarks,
          )
        ) {
          return failure("render_mismatch");
        }
        requireLive();
        const page = await measureSigningMarkPixels(
          request.width,
          background,
          marked,
          pageMarks,
          owned,
          requireLive,
        );
        requireLive();
        pages.push(Object.freeze({ geometry, ...page }));
      } finally {
        background.fill(0);
        marked.fill(0);
        owned.delete(background);
        owned.delete(marked);
      }
    }

    const current = readSigningFieldClearance(binding, lane);
    requireLive();
    if (current !== true) return failure("review_mismatch");
    clearOwned();
    evidence = Object.freeze({
      documentSlot,
      documentId,
      documentVersionId,
      mode,
      pages: Object.freeze(pages.slice()),
    });
    pages.length = 0;
    const result = Object.freeze({ success: true as const });
    displayPdf =
      lane === "standard" && !("stencils" in pair) ? pair.pdf : undefined;
    checkedSlots.set(result, (currentRuntime, take) => {
      if (currentRuntime !== runtime || !isLive()) {
        owner.revoke();
        return undefined;
      }
      const checked = evidence;
      const pdf = displayPdf;
      if (take) {
        checkedSlots.delete(result);
        owner.workSignal.removeEventListener("abort", clear);
        clear();
      }
      return checked && Object.freeze({ facts: checked, pdf });
    });
    return result;
  } catch (error) {
    return failure(
      error instanceof PixelCheckError ? error.code : "processing_unavailable",
    );
  } finally {
    if (!evidence) {
      owner.revoke();
      clear();
    }
  }
}

/** Read only live, complete slot digests for the exact private runtime. */
export function readCheckedSigningMarkPixels(result: object, runtime: object) {
  return checkedSlots.get(result)?.(runtime)?.facts;
}

/** Release the per-slot pixel job when its evidence enters the private set. */
export function takeCheckedSigningMarkPixels(result: object, runtime: object) {
  return checkedSlots.get(result)?.(runtime, true)?.facts;
}

/** Move the checked preview into its private display owner's custody. */
export function takeCheckedSigningMarkDisplay(result: object, runtime: object) {
  const checked = checkedSlots.get(result)?.(runtime, true);
  return checked?.pdf ? { facts: checked.facts, pdf: checked.pdf } : undefined;
}
