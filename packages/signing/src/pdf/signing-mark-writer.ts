// SPDX-License-Identifier: AGPL-3.0-or-later

import { readPdfFieldSetForReview } from "./field-coordinates.ts";
import { readPdfDrawingCancellation } from "./job-cancellation.ts";
import {
  readSigningFieldBackgrounds,
  readSigningFieldClearance,
} from "./signing-field-clearance.ts";
import {
  createSigningMarkDrawingJob,
  createStandardReopenedSigningMarkDrawingJob,
} from "./signing-mark-drawing.ts";
import {
  verifyOwnedSigningMarkPreview,
  type OwnedSigningMarkPreview,
  type SigningMarkReadbackOptions,
} from "./signing-mark-readback.ts";
import {
  prepareMarkWriter,
  readMarkWriterBudget,
  serializeMarkWriter,
  SigningMarkWriterError,
  type SigningMarkWriter,
} from "./signing-mark-writer-document.ts";

type Binding = Parameters<typeof createSigningMarkDrawingJob>[0];
type DrawingJob = Extract<
  ReturnType<typeof createSigningMarkDrawingJob>,
  { success: true }
>;
type DrawingOptions = NonNullable<Parameters<DrawingJob["build"]>[0]>;
type Lane = NonNullable<Parameters<typeof readPdfFieldSetForReview>[2]>;
type Options = Readonly<{
  documentSlot: number;
  budget: unknown;
  clearance?: DrawingOptions["clearance"];
  requireCurrent?: () => void;
  reserve?: (
    usage: Readonly<{
      bytes: number;
      pages: number;
      objects: number;
      streams: number;
      streamBytes: number;
      operators: number;
    }>,
  ) => boolean;
}>;

type Checked = Extract<
  Awaited<ReturnType<typeof verifyOwnedSigningMarkPreview>>,
  { success: true }
>;
const pendingPreviews = new WeakMap<
  object,
  () => OwnedSigningMarkPreview | undefined
>();
const checkedPreviews = new WeakMap<object, Checked>();

function registerPendingPreview(key: object, preview: OwnedSigningMarkPreview) {
  const { retirementSignal } = preview;
  let pending: OwnedSigningMarkPreview | undefined = preview;
  const clear = () => {
    pending = undefined;
  };
  retirementSignal.addEventListener("abort", clear, { once: true });
  pendingPreviews.set(key, () => {
    retirementSignal.removeEventListener("abort", clear);
    const owned = pending;
    clear();
    return owned;
  });
}

/** Consume a writer handoff once. Only the registered preview can enter readback. */
export async function checkSigningMarkPreview(
  preview: object,
  binding: Binding,
  options: SigningMarkReadbackOptions,
) {
  const take = pendingPreviews.get(preview);
  pendingPreviews.delete(preview);
  if (!take) return failure("verification_failed");
  const pending = take();
  if (!pending) return failure("processing_unavailable");
  const verified = await verifyOwnedSigningMarkPreview(
    pending,
    binding,
    options,
  );
  if (!verified.success) return verified;
  if (!verified.read()) return failure("processing_unavailable");
  const result = Object.freeze({ success: true as const });
  checkedPreviews.set(result, verified);
  return result;
}

/** Give T203 the one exact checked pair while its private job is still live. */
export function readCheckedSigningMarkPreview(result: object) {
  const checked = checkedPreviews.get(result);
  checkedPreviews.delete(result);
  return checked?.read();
}

function failure(code: SigningMarkWriterError["code"] | "ungranted_slot") {
  return Object.freeze({ success: false as const, code });
}

/** Issue the single-use private writer for a fresh or sealed-reopened set. */
export function createSigningMarkPreviewWriter(
  writer: SigningMarkWriter,
  input: Binding,
) {
  return createPreviewWriter(writer, input, "normalized-or-sealed");
}

/** Keep the standard persisted path separate from the sealed opener. */
export function createStandardReopenedSigningMarkPreviewWriter(
  writer: SigningMarkWriter,
  input: Binding,
) {
  return createPreviewWriter(writer, input, "standard");
}

function createPreviewWriter(
  writer: SigningMarkWriter,
  input: Binding,
  lane: Lane,
) {
  const createDrawing =
    lane === "standard"
      ? createStandardReopenedSigningMarkDrawingJob
      : createSigningMarkDrawingJob;
  const drawing = createDrawing(input);
  if (!drawing.success) return drawing;

  // T188 has checked that these are fixed own data properties. Get their
  // exact identities without consulting caller getters during writer custody.
  try {
    const values = Object.getOwnPropertyDescriptors(input);
    const normalized: unknown = values.normalized?.value;
    const review: unknown = values.review?.value;
    const assignment = values.assignment?.value as Binding["assignment"];
    const draft: unknown = values.draft?.value;
    const cancellation = readPdfDrawingCancellation(values.signal?.value);
    if (cancellation && !cancellation.isRevoked()) {
      return bindWriter(
        writer,
        Object.freeze({
          normalized,
          review,
          assignment,
          draft,
          signal: cancellation.signal,
        }),
        cancellation,
        lane,
        drawing,
      );
    }
  } catch {
    // Identity and cancellation failures have a fixed result.
  }
  drawing.invalidate();
  return failure("processing_unavailable");
}

function bindWriter(
  writer: SigningMarkWriter,
  binding: Binding,
  owner: NonNullable<ReturnType<typeof readPdfDrawingCancellation>>,
  lane: Lane,
  drawing: DrawingJob,
) {
  const { normalized, review, signal } = binding;
  const { workSignal, retirementSignal } = owner;
  let started = false;

  function requireActive(requireCurrent?: () => void) {
    requireCurrent?.();
    if (owner.isRevoked()) {
      throw new SigningMarkWriterError("processing_unavailable");
    }
  }

  async function write(options: Options) {
    if (started) return failure("processing_unavailable");
    started = true;
    let completed = false;
    const buffers: Uint8Array<ArrayBuffer>[] = [];
    const own = (bytes: Uint8Array<ArrayBuffer>) => {
      buffers.push(bytes);
      return bytes;
    };
    const clearBuffers = () => {
      for (const bytes of buffers) {
        const length = Reflect.get(Uint8Array.prototype, "byteLength", bytes);
        if (length > 0) Uint8Array.prototype.fill.call(bytes, 0);
      }
      buffers.length = 0;
    };

    try {
      const { documentSlot, budget, clearance, requireCurrent, reserve } =
        options;
      const guardOwner = () => requireActive(requireCurrent);
      guardOwner();
      const limits = readMarkWriterBudget(budget);
      if (!limits?.success) return failure("processing_limit");
      const checked = readPdfFieldSetForReview(normalized, review, lane);
      const backgrounds = readSigningFieldBackgrounds(
        normalized,
        review,
        signal,
        lane,
      );
      guardOwner();
      if (!checked || !backgrounds) return failure("review_mismatch");
      if (
        !Number.isSafeInteger(documentSlot) ||
        documentSlot < 1 ||
        !drawing.grantsSlot(documentSlot)
      ) {
        return failure("ungranted_slot");
      }

      const background = backgrounds[documentSlot - 1];
      const measure = prepareMarkWriter(
        writer,
        checked.normalized,
        background,
        documentSlot,
        limits.data,
      );
      if (!measure(undefined, 0)) return failure("processing_limit");

      let sizing: ReturnType<typeof measure>;
      const staged = await drawing.build(
        { clearance },
        (documents, stagedBytes) => {
          sizing = measure(documents.get(documentSlot - 1), stagedBytes);
          if (!sizing) return false;
          const {
            measured,
            exactBytes,
            objects,
            streams,
            streamBytes,
            operators,
          } = sizing;
          return (
            reserve?.({
              bytes: exactBytes,
              pages: measured.pageCount,
              objects,
              streams,
              streamBytes,
              operators,
            }) ?? true
          );
        },
      );
      if (!staged.success) return staged;
      guardOwner();
      if (!sizing) return failure("verification_failed");

      const projection = staged.read();
      guardOwner();
      const slot = projection?.documents.find(
        (doc) => doc.documentSlot === documentSlot,
      );
      const { measured } = sizing;
      if (
        !slot ||
        slot.documentId !== measured.documentId ||
        slot.documentVersionId !== measured.documentVersionId ||
        slot.pages.length !== measured.pageCount ||
        slot.pages.some(
          (page, index) =>
            page.pageNumber !== index + 1 ||
            page.pageObjectNumber !== measured.pages[index].objectNumber,
        )
      ) {
        return failure("review_mismatch");
      }

      const guard = () => {
        const current = readSigningFieldClearance(binding, lane);
        guardOwner();
        if (current !== true) {
          throw new SigningMarkWriterError("review_mismatch");
        }
      };
      // This signal is private to the job. Revocation releases writer copies
      // even while the writer is suspended. T188 clears the issued masks.
      workSignal.addEventListener("abort", clearBuffers, { once: true });
      guard();
      const pdf = await serializeMarkWriter(
        writer,
        sizing,
        slot,
        background,
        guard,
        own,
      );
      const result = Object.freeze({
        success: true as const,
        mode: checked.normalized.mode,
        documentSlot,
        documentId: slot.documentId,
        documentVersionId: slot.documentVersionId,
        pageCount: slot.pages.length,
      });
      workSignal.removeEventListener("abort", clearBuffers);
      clearBuffers();
      completed = owner.complete(guard);
      if (!completed) return failure("processing_unavailable");

      const pending = Object.freeze({
        ...result,
        pdf,
        originalBackground: background.pdf,
        binding,
        retirementSignal,
        lane,
      });
      registerPendingPreview(result, pending);
      return result;
    } catch (error) {
      if (owner.isRevoked()) return failure("processing_unavailable");
      return failure(
        error instanceof SigningMarkWriterError
          ? error.code
          : "processing_unavailable",
      );
    } finally {
      if (!completed) {
        workSignal.removeEventListener("abort", clearBuffers);
        clearBuffers();
        drawing.invalidate();
      }
    }
  }

  return Object.freeze({
    success: true as const,
    write,
    invalidate: drawing.invalidate,
  });
}
