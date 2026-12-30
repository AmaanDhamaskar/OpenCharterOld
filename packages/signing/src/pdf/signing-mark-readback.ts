// SPDX-License-Identifier: AGPL-3.0-or-later

import { readPdfFieldSetForReview } from "./field-coordinates.ts";
import {
  isPdfJobAborted,
  readPdfDrawingCancellation,
} from "./job-cancellation.ts";
import { PDF_LAYOUT_MAX_XREF_ENTRIES } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  readSigningFieldBackgrounds,
  readSigningFieldClearance,
} from "./signing-field-clearance.ts";
import {
  createSigningMarkDrawingJob,
  createStandardReopenedSigningMarkDrawingJob,
  type SigningMarkDrawingUsage,
} from "./signing-mark-drawing.ts";
import {
  checkMarkedPdfProfile,
  readbackChunkBytes,
  SigningMarkReadbackProfileError,
} from "./signing-mark-readback-profile.ts";
import { readMarkWriterBudget } from "./signing-mark-writer-document.ts";
import { pdfSourceOperatorLimits } from "./source-operators.ts";
import { pdfStreamLimits } from "./streams.ts";
import { PdfValueReader } from "./values.ts";

type Binding = Parameters<typeof createSigningMarkDrawingJob>[0];
type Lane = NonNullable<Parameters<typeof readPdfFieldSetForReview>[2]>;
type DrawingJob = Extract<
  ReturnType<typeof createSigningMarkDrawingJob>,
  { success: true }
>;
type DrawingOptions = NonNullable<Parameters<DrawingJob["build"]>[0]>;
type ParsedBudget = Extract<
  ReturnType<typeof readMarkWriterBudget>,
  { success: true }
>["data"];
type Cancellation = NonNullable<ReturnType<typeof readPdfDrawingCancellation>>;
type Background = NonNullable<
  ReturnType<typeof readSigningFieldBackgrounds>
>[number];

export type SigningMarkReadbackOptions = Readonly<{
  budget: unknown;
  clearance: NonNullable<DrawingOptions["clearance"]>;
}>;

export type OwnedSigningMarkPreview = Readonly<{
  binding: Binding;
  lane: Lane;
  retirementSignal: AbortSignal;
  pdf: Blob;
  originalBackground: Blob;
  documentSlot: number;
  mode: "sealed" | "standard";
  documentId: string;
  documentVersionId: string;
  pageCount: number;
}>;

type FailureCode =
  | "processing_unavailable"
  | "processing_limit"
  | "review_mismatch"
  | "verification_failed";

class ReadbackError extends Error {
  readonly code: FailureCode;

  constructor(code: FailureCode) {
    super(code);
    this.code = code;
  }
}

function failure(code: FailureCode) {
  return Object.freeze({ success: false as const, code });
}

function fits(
  { pdf, originalBackground, pageCount }: OwnedSigningMarkPreview,
  background: Background,
  budget: ParsedBudget,
  marks?: SigningMarkDrawingUsage,
  stagedBytes = 0,
) {
  const streams = 2 * pageCount + (marks?.streams ?? 0);
  const objects = 2 + pageCount + streams;
  const streamBytes = background.images.reduce(
    (total, image, index) =>
      total + image.size + background.drawings[index].size,
    marks?.streamBytes ?? 0,
  );
  const operators = 7 * pageCount + (marks?.operators ?? 0);
  return (
    objects < PDF_LAYOUT_MAX_XREF_ENTRIES &&
    objects <= budget.remainingSetObjects &&
    streams <= pdfStreamLimits.streams &&
    streams <= budget.remainingSetStreams &&
    streamBytes <= budget.remainingSetStreamBytes &&
    operators <= pdfSourceOperatorLimits.operators &&
    operators <= budget.remainingSetOperators &&
    // The immutable preview, its input copy, the strict reader snapshot,
    // the originating background, and the two transient comparison chunks.
    3 * pdf.size +
      originalBackground.size +
      2 * readbackChunkBytes +
      stagedBytes <=
      budget.remainingWorkingBytes
  );
}

function linkCancellation(prior: AbortSignal, owner: Cancellation) {
  const unlink = () => prior.removeEventListener("abort", owner.revoke);
  owner.workSignal.addEventListener("abort", unlink, { once: true });
  prior.addEventListener("abort", owner.revoke, { once: true });
}

async function requireSameBackground(
  original: Blob,
  independent: Blob,
  requireCurrent: () => void,
) {
  if (original.size !== independent.size) {
    throw new ReadbackError("review_mismatch");
  }
  for (let start = 0; start < original.size; start += readbackChunkBytes) {
    requireCurrent();
    const end = start + readbackChunkBytes;
    const first = new Uint8Array(
      await original.slice(start, end).arrayBuffer(),
    );
    try {
      requireCurrent();
      const second = new Uint8Array(
        await independent.slice(start, end).arrayBuffer(),
      );
      try {
        requireCurrent();
        if (
          first.length !== second.length ||
          first.some((byte, i) => byte !== second[i])
        ) {
          throw new ReadbackError("review_mismatch");
        }
      } finally {
        second.fill(0);
      }
    } finally {
      first.fill(0);
    }
  }
}

/** Check the writer-owned artifact using a new full measurement and clearance job. */
export async function verifyOwnedSigningMarkPreview(
  original: OwnedSigningMarkPreview,
  input: Binding,
  options: SigningMarkReadbackOptions,
) {
  const {
    lane,
    retirementSignal,
    pdf,
    documentSlot,
    mode,
    documentId,
    documentVersionId,
    pageCount,
  } = original;
  let drawing: DrawingJob | undefined;
  let clearDrawing: (() => void) | undefined;
  let owner: Cancellation | undefined;
  let inputBytes: Uint8Array<ArrayBuffer> | undefined;
  let reader: PdfValueReader | undefined;
  let checked = false;

  function clearBytes() {
    inputBytes?.fill(0);
    inputBytes = undefined;
    reader?.clearPdfBytes();
    reader = undefined;
  }

  try {
    if (isPdfJobAborted(retirementSignal)) {
      return failure("processing_unavailable");
    }
    const values = Object.getOwnPropertyDescriptors(input);
    const keys = ["normalized", "review", "assignment", "draft", "signal"];
    if (
      keys.some((key) => {
        const value = values[key];
        return (
          !value?.enumerable || value.configurable || value.writable !== false
        );
      })
    ) {
      return failure("review_mismatch");
    }
    // Only fixed own data can bind the new set to the original draft and assignment.
    // T188 validates the complete immutable shape and the new set independently.
    if (
      values.normalized?.value === original.binding.normalized ||
      values.signal?.value === original.binding.signal ||
      values.review?.value !== original.binding.review ||
      values.assignment?.value !== original.binding.assignment ||
      values.draft?.value !== original.binding.draft
    ) {
      return failure("review_mismatch");
    }
    const normalized: unknown = values.normalized?.value;
    const ownerSignal: unknown = values.signal?.value;
    const review = original.binding.review;
    owner = readPdfDrawingCancellation(ownerSignal);
    if (!owner || owner.isRevoked()) return failure("processing_unavailable");
    const { signal } = owner;
    const bound = Object.freeze({ normalized, review, signal });
    const fresh = readSigningFieldClearance(bound, lane);
    if (owner.isRevoked() || isPdfJobAborted(retirementSignal)) {
      return failure("processing_unavailable");
    }
    if (fresh !== false) return failure("review_mismatch");

    const createDrawing =
      lane === "standard"
        ? createStandardReopenedSigningMarkDrawingJob
        : createSigningMarkDrawingJob;
    const created = createDrawing(input);
    if (!created.success) return created;
    drawing = created;
    linkCancellation(retirementSignal, owner);

    const limit = readMarkWriterBudget(options.budget);
    const artifactLimit =
      mode === "sealed"
        ? pdfProcessingLimits.sealedBytesPerArtifact
        : pdfProcessingLimits.standardBytesPerArtifact;
    if (
      !limit?.success ||
      pageCount > limit.data.remainingSetPages ||
      pdf.size > Math.min(limit.data.remainingSetBytes, artifactLimit)
    ) {
      return failure("processing_limit");
    }
    const budget = limit.data;
    const measured = readPdfFieldSetForReview(normalized, review, lane);
    const backgrounds = readSigningFieldBackgrounds(
      normalized,
      review,
      signal,
      lane,
    );
    const document = measured?.normalized.documents[documentSlot - 1];
    const background = backgrounds?.[documentSlot - 1];
    if (
      !drawing.grantsSlot(documentSlot) ||
      measured?.normalized.mode !== mode ||
      document?.documentId !== documentId ||
      document.documentVersionId !== documentVersionId ||
      document.pageCount !== pageCount ||
      !background ||
      background.images.length !== pageCount ||
      background.drawings.length !== pageCount
    ) {
      return failure("review_mismatch");
    }
    if (!fits(original, background, budget)) return failure("processing_limit");
    const clearance = options.clearance;
    if (!clearance) return failure("review_mismatch");
    if (owner.isRevoked() || isPdfJobAborted(retirementSignal)) {
      return failure("processing_unavailable");
    }
    // Clear the strict snapshot on private abort, even during a pending Blob read.
    owner.workSignal.addEventListener("abort", clearBytes, { once: true });
    const staged = await drawing.build({ clearance }, (documents, bytes) => {
      const marks = documents.get(documentSlot - 1);
      return fits(original, background, budget, marks, bytes);
    });
    if (!staged.success) return staged;
    clearDrawing = staged.clear;

    function requireActive() {
      if (isPdfJobAborted(signal) || isPdfJobAborted(retirementSignal)) {
        throw new ReadbackError("processing_unavailable");
      }
    }

    function requireCurrent() {
      requireActive();
      const live = readSigningFieldClearance(bound, lane);
      requireActive();
      if (live !== true) throw new ReadbackError("review_mismatch");
    }

    requireCurrent();
    const evidence = staged.readForReadback();
    const slot = evidence?.drawing.documents.find(
      (entry) => entry.documentSlot === documentSlot,
    );
    requireCurrent();
    if (
      !evidence ||
      slot?.documentId !== documentId ||
      slot.documentVersionId !== documentVersionId
    ) {
      return failure("review_mismatch");
    }
    await requireSameBackground(
      original.originalBackground,
      background.pdf,
      requireActive,
    );
    requireCurrent();
    inputBytes = new Uint8Array(await pdf.arrayBuffer());
    requireCurrent();
    reader = new PdfValueReader(inputBytes);
    inputBytes.fill(0);
    inputBytes = undefined;
    const markedPages = await checkMarkedPdfProfile(
      reader,
      {
        document,
        drawing: slot,
        stencils: evidence.stencils,
        background,
        remainingSetObjects: budget.remainingSetObjects,
      },
      requireActive,
    );
    clearBytes();
    clearDrawing();
    requireCurrent();
    checked = true;

    return Object.freeze({
      success: true as const,
      read() {
        try {
          requireCurrent();
          return Object.freeze({
            pdf,
            background: background.pdf,
            markedPages,
            lane,
            binding: Object.freeze({
              ...bound,
              assignment: original.binding.assignment,
              draft: original.binding.draft,
            }),
            mode,
            documentSlot,
            documentId,
            documentVersionId,
            pageCount,
          });
        } catch {
          owner?.revoke();
          return undefined;
        }
      },
    });
  } catch (error) {
    if (owner?.isRevoked() || isPdfJobAborted(retirementSignal)) {
      return failure("processing_unavailable");
    }
    if (error instanceof ReadbackError) return failure(error.code);
    if (error instanceof SigningMarkReadbackProfileError) {
      return failure("verification_failed");
    }
    // The strict PDF readers use fixed codes for structural agreement and limits.
    if (error instanceof Error && /^invalid_pdf_/.test(error.message)) {
      return failure("verification_failed");
    }
    if (error instanceof Error && /^pdf_\w+_limit$/.test(error.message)) {
      return failure("processing_limit");
    }
    return failure("processing_unavailable");
  } finally {
    owner?.workSignal.removeEventListener("abort", clearBytes);
    clearBytes();
    clearDrawing?.();
    if (!checked) drawing?.invalidate();
  }
}
