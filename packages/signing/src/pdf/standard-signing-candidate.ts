// SPDX-License-Identifier: AGPL-3.0-or-later

import { readData } from "../review-commitment-projections.ts";
import {
  freezePdfBlankCandidate,
  PdfBlankCandidateError,
} from "./blank-candidate.ts";
import {
  createFrozenGrantSigningMarkDrawingJob,
  type FrozenGrantSigningReview,
  type GrantSigningSource,
} from "./grant-instrument-fields.ts";
import { readPdfFieldSetForReview } from "./field-coordinates.ts";
import {
  isPdfJobAborted,
  readPdfDrawingCancellation,
} from "./job-cancellation.ts";
import {
  readSigningFieldBackgrounds,
  readSigningFieldClearance,
} from "./signing-field-clearance.ts";
import {
  createMarkWriterDocument,
  prepareMarkWriter,
  readMarkWriterBudget,
  SigningMarkWriterError,
  type SigningMarkWriter,
} from "./signing-mark-writer-document.ts";
import {
  createStandardSigningMarkDrawingJob,
  readStandardSigningMarkApproval,
  type FrozenStandardSigningReview,
} from "./standard-signing-mark-drawing.ts";

type Input = Parameters<typeof createStandardSigningMarkDrawingJob>[0];
type Drawing = Extract<
  ReturnType<typeof createStandardSigningMarkDrawingJob>,
  { success: true }
>;
export type PrepareCandidateDrawing = (
  reserveWorkingBytes?: (bytes: number) => boolean,
) =>
  | ReturnType<typeof createStandardSigningMarkDrawingJob>
  | ReturnType<typeof createFrozenGrantSigningMarkDrawingJob>;

type Constraints<Frozen = FrozenStandardSigningReview> = Readonly<{
  frozen: Frozen;
  reserveApprovalWorkingBytes: (bytes: number) => boolean;
  approve: (binding: string, partyBinding?: string) => boolean;
  measureCandidate: (bytes: number) => void;
  reserveObjects: (objects: number) => boolean;
  requireCurrent: () => void;
}>;

type Writer = SigningMarkWriter & Parameters<typeof freezePdfBlankCandidate>[0];
type Options = Readonly<{
  documentSlot: number;
  documentId: string;
  documentVersionId: string;
  budget: unknown;
  clearance?: NonNullable<Parameters<Drawing["build"]>[0]>["clearance"];
}>;

type Candidate = Awaited<ReturnType<typeof freezePdfBlankCandidate>> &
  Readonly<{
    documentSlot: number;
    documentId: string;
    documentVersionId: string;
    originalBackground: Blob;
    retirementSignal: AbortSignal;
  }>;

type OwnedCandidate = Readonly<{
  artifact: Candidate;
  sourceSignal: AbortSignal;
  approval: string;
  partyBinding?: string;
  grantReview?: FrozenGrantSigningReview;
}>;

const candidates = new WeakMap<object, () => OwnedCandidate | undefined>();
const grantCandidates = new WeakMap<object, () => OwnedCandidate | undefined>();

/** Consume only a genuine, live T219 handoff, including its private source binding. */
export function readStandardSigningCandidateForReadback(handoff: object) {
  return candidates.get(handoff)?.();
}

export function readGrantSigningCandidateForReadback(handoff: object) {
  return grantCandidates.get(handoff)?.();
}

function failure(code: SigningMarkWriterError["code"]) {
  return Object.freeze({ success: false as const, code });
}

/** Consume one reopened standard review to freeze one exact private slot. */
export function createStandardSigningCandidateJob(
  writer: Writer,
  input: Input,
  constraints?: Constraints,
) {
  return createSigningCandidateJob(writer, input, constraints, (reserve) =>
    createStandardSigningMarkDrawingJob(input, reserve, constraints?.frozen),
  );
}

/** Freeze a grant slot under the private v2 attempt and checked instrument fields. */
export function createGrantSigningCandidateJob(
  writer: Writer,
  input: GrantSigningSource,
  constraints: Constraints<FrozenGrantSigningReview>,
) {
  const { frozen } = constraints;
  return createSigningCandidateJob(
    writer,
    input,
    constraints,
    (reserve) => createFrozenGrantSigningMarkDrawingJob(input, frozen, reserve),
    frozen,
  );
}

function createSigningCandidateJob(
  writer: Writer,
  input: Pick<Input, "normalized" | "review" | "signal">,
  constraints: Constraints | undefined,
  prepare: PrepareCandidateDrawing,
  grantReview?: FrozenGrantSigningReview,
) {
  const custody = grantReview ? grantCandidates : candidates;
  const created = prepare(constraints?.reserveApprovalWorkingBytes);
  if (!created.success) return created;
  const drawing = created;
  const owner = readPdfDrawingCancellation(readData(input, "signal"));
  const approval =
    "approval" in drawing
      ? drawing.approval
      : readStandardSigningMarkApproval(drawing);
  if (!owner || owner.isRevoked() || !approval) {
    drawing.invalidate();
    return failure("processing_unavailable");
  }
  const partyBinding =
    "partyBinding" in drawing ? drawing.partyBinding : undefined;
  if (constraints && !constraints.approve(approval, partyBinding)) {
    drawing.invalidate();
    return failure("review_mismatch");
  }
  const { signal, workSignal, retirementSignal, isRevoked, complete } = owner;
  const source = Object.freeze({
    sourceSignal: signal,
    approval,
    ...(partyBinding && { partyBinding }),
    ...(grantReview && { grantReview }),
  });
  const normalized = readData(input, "normalized");
  const review = readData(input, "review");
  const binding = Object.freeze({ normalized, review, signal });
  let started = false;

  function requireActive() {
    constraints?.requireCurrent();
    if (isRevoked()) {
      throw new SigningMarkWriterError("processing_unavailable");
    }
  }

  function guard() {
    requireActive();
    const current = readSigningFieldClearance(binding, "standard");
    requireActive();
    if (current !== true) throw new SigningMarkWriterError("review_mismatch");
  }

  async function write(options: Options) {
    if (started) return failure("processing_unavailable");
    started = true;
    let completed = false;
    const buffers: Uint8Array<ArrayBuffer>[] = [];

    function clearBuffers() {
      for (const bytes of buffers) {
        const length = Reflect.get(Uint8Array.prototype, "byteLength", bytes);
        if (length > 0) Uint8Array.prototype.fill.call(bytes, 0);
      }
      buffers.length = 0;
    }

    try {
      requireActive();
      const { documentSlot, documentId, documentVersionId, budget, clearance } =
        options;
      const limits = readMarkWriterBudget(budget);
      if (!limits?.success) return failure("processing_limit");
      const checked = readPdfFieldSetForReview(normalized, review, "standard");
      const backgrounds = readSigningFieldBackgrounds(
        normalized,
        review,
        signal,
        "standard",
      );
      requireActive();
      if (
        checked?.normalized.mode !== "standard" ||
        !backgrounds ||
        !Number.isSafeInteger(documentSlot) ||
        documentSlot < 1
      ) {
        return failure("review_mismatch");
      }
      const index = documentSlot - 1;
      const expected = checked.normalized.documents[index];
      const background = backgrounds[index];
      if (
        !background ||
        !expected ||
        expected.documentId !== documentId ||
        expected.documentVersionId !== documentVersionId
      ) {
        return failure("review_mismatch");
      }

      const measure = prepareMarkWriter(
        writer,
        checked.normalized,
        background,
        documentSlot,
        limits.data,
        {
          writer,
          originalSetBytes: backgrounds.reduce(
            (sum, entry) => sum + entry.pdf.size,
            0,
          ),
        },
      );
      if (!measure(undefined, 0)) return failure("processing_limit");

      let sizing: ReturnType<typeof measure>;
      const staged = await drawing.build(
        {
          clearance: clearance && {
            ...clearance,
            requireCurrent: requireActive,
          },
        },
        (documents, bytes) => {
          sizing = measure(documents.get(index), bytes);
          return sizing !== undefined;
        },
      );
      if (!staged.success) return staged;
      guard();
      if (!sizing) return failure("verification_failed");
      constraints?.measureCandidate(sizing.exactBytes);
      const slot = staged.read()?.documents[index];
      guard();
      if (
        slot?.documentSlot !== documentSlot ||
        slot.documentId !== documentId ||
        slot.documentVersionId !== documentVersionId ||
        slot.pages.length !== expected.pageCount ||
        slot.pages.some(
          (page, pageIndex) =>
            page.pageNumber !== pageIndex + 1 ||
            page.pageObjectNumber !== expected.pages[pageIndex].objectNumber,
        )
      ) {
        return failure("review_mismatch");
      }

      workSignal.addEventListener("abort", clearBuffers, { once: true });
      const document = await createMarkWriterDocument(
        writer,
        sizing,
        slot,
        background,
        guard,
        (bytes) => {
          buffers.push(bytes);
          return bytes;
        },
      );
      const { remainingSetBytes, remainingSetPages } = limits.data;
      const candidate = await freezePdfBlankCandidate(
        writer,
        document,
        {
          mode: "standard",
          documentId,
          documentVersionId,
          reviewedPageCount: expected.pageCount,
          remainingSetBytes,
          remainingSetPages,
        },
        {
          exactBytes: sizing.exactBytes,
          objects: sizing.objects,
          reserveObjects: constraints?.reserveObjects,
          signal: workSignal,
          requireCurrent: guard,
        },
      );

      clearBuffers();
      completed = complete(guard);
      if (!completed) return failure("processing_unavailable");

      const artifact = Object.freeze({
        ...candidate,
        documentSlot,
        documentId,
        documentVersionId,
        originalBackground: background.pdf,
        retirementSignal,
      });
      let pending: Candidate | undefined = artifact;
      const retire = () => {
        pending = undefined;
        custody.delete(handoff);
      };
      function take() {
        const candidate = pending;
        retire();
        retirementSignal.removeEventListener("abort", retire);
        if (!candidate || isPdfJobAborted(retirementSignal)) return undefined;
        return Object.freeze({ artifact: candidate, ...source });
      }

      const handoff = Object.freeze({
        success: true as const,
        read: () => take()?.artifact,
      });
      retirementSignal.addEventListener("abort", retire, { once: true });
      custody.set(handoff, take);
      return handoff;
    } catch (error) {
      if (isRevoked()) return failure("processing_unavailable");
      if (error instanceof PdfBlankCandidateError) {
        return failure(
          error.code === "invalid_document"
            ? "verification_failed"
            : error.code,
        );
      }
      return failure(
        error instanceof SigningMarkWriterError
          ? error.code
          : "processing_unavailable",
      );
    } finally {
      workSignal.removeEventListener("abort", clearBuffers);
      clearBuffers();
      if (!completed) drawing.invalidate();
    }
  }

  return Object.freeze({
    success: true as const,
    write,
    invalidate: drawing.invalidate,
  });
}
