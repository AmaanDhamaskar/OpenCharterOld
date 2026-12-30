// SPDX-License-Identifier: AGPL-3.0-or-later

import { setImmediate } from "node:timers/promises";
import { types } from "node:util";
import { z } from "zod";
import { isRecord, readData } from "../review-commitment-projections.ts";
import { recordData } from "../sealed/browser-data.ts";
import { readPdfFieldSetForReview } from "./field-coordinates.ts";
import {
  createPdfDrawingCancellation,
  isPdfJobAborted,
  readPdfDrawingCancellation,
} from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  pdfGeometryPixelsPerDocument,
  pdfGeometryPixelsPerSet,
} from "./page-geometry.ts";
import {
  readSigningFieldBackgrounds,
  readSigningFieldClearance,
} from "./signing-field-clearance.ts";
import { PdfNormalizedReopenError } from "./normalized-reopen.ts";
import { openStandardReviewRenditionSet } from "./review-rendition-set.ts";
import { ReviewRenditionError } from "./review-rendition.ts";
import { readMarkWriterBudget } from "./signing-mark-writer-document.ts";
import { createStandardSigningCandidateJob } from "./standard-signing-candidate.ts";
import {
  isFrozenStandardSigningHistory,
  type FrozenStandardSigningReview,
  type StandardSigningSlot,
} from "./standard-signing-mark-drawing.ts";
import {
  checkStandardSigningCandidate,
  takeCheckedStandardSigningCandidate,
} from "./standard-signing-readback.ts";

type Writer = Parameters<typeof createStandardSigningCandidateJob>[0];
type Input = Parameters<typeof createStandardSigningCandidateJob>[1];
type ReadbackOptions = Parameters<typeof checkStandardSigningCandidate>[2];
type Checked = NonNullable<
  ReturnType<typeof takeCheckedStandardSigningCandidate>
>;
type CheckedSlot = Pick<Checked, "pdf" | "coverage" | "pixels" | "usage">;
type Attempt = FrozenStandardSigningReview &
  Readonly<{
    attemptId: string;
    journalHead: string;
    deadline: number;
    owner: AbortSignal;
  }>;
type Selection = Readonly<{
  attempt: Attempt;
  slot: StandardSigningSlot;
  phase: "write" | "readback";
  signal: AbortSignal;
  remainingWorkingBytes: number;
  reopen: (
    input: Parameters<typeof openStandardReviewRenditionSet>[0],
    openSlot: Parameters<typeof openStandardReviewRenditionSet>[1],
  ) => ReturnType<typeof openStandardReviewRenditionSet>;
}>;
type Options = Readonly<{
  attempt: Attempt;
  runtime: object;
  current: () => Readonly<{ attempt: Attempt; runtime: object }> | undefined;
  slots: readonly StandardSigningSlot[];
  budget: unknown;
  remainingClearanceBytes: number;
  remainingRenderPages: number;
  remainingPixels: number;
  reservedProcessBytes: number;
  open: (
    selection: Selection,
  ) => Promise<Readonly<{ attempt: Attempt; input: Input }>>;
  clearance: (
    ...args: [...Parameters<ReadbackOptions["clearance"]>, runtime: object]
  ) => Promise<unknown>;
  render: ReadbackOptions["render"];
}>;

const id = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const attemptIdentity = z.strictObject({
  attemptId: id,
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  reviewCommitment: digest,
  journalHead: digest,
});
const slotSchema = z.strictObject({
  documentSlot: z.int().min(1).max(pdfProcessingLimits.documents),
  documentId: id,
  documentVersionId: id,
});
const maxProcessBytes = 384 * 1024 * 1024;
const clearancePasses = 2 * pdfProcessingLimits.documents;
const maxClearanceBytes = clearancePasses * pdfProcessingLimits.bytesPerSet;
const maxRenderPages = (clearancePasses + 2) * pdfProcessingLimits.pagesPerSet;
type LeasedSlot = Omit<CheckedSlot, "pdf"> &
  Readonly<{
    readPdf: () => Promise<Uint8Array<ArrayBuffer> | undefined>;
  }>;
type StagedSet = Readonly<{
  attemptId: string;
  journalHead: string;
  slots: readonly LeasedSlot[];
  retirementSignal: AbortSignal;
  isCurrent: () => boolean;
}>;
let activeSet: object | undefined;
type ConsumeSet = (set: StagedSet) => void | Promise<void>;
const stagedSets = new WeakMap<
  object,
  (attempt: object, runtime: object, consume: ConsumeSet) => Promise<boolean>
>();

type ProcessingFailure = "processing_limit" | "processing_unavailable";
type FailureCode = ProcessingFailure | "review_mismatch";

class SetError extends Error {
  readonly code: FailureCode;

  constructor(code: FailureCode) {
    super(code);
    this.code = code;
  }
}

function failure(code: FailureCode) {
  return Object.freeze({ success: false as const, code });
}

function readSlots(input: unknown, frozen = false) {
  if (
    types.isProxy(input) ||
    !Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Array.prototype ||
    input.length < 1 ||
    input.length > pdfProcessingLimits.documents ||
    Reflect.ownKeys(input).length !== input.length + 1 ||
    (frozen && !Object.isFrozen(input))
  ) {
    throw new SetError("review_mismatch");
  }
  const documents = new Set<string>();
  const versions = new Set<string>();
  return Object.freeze(
    Array.from({ length: input.length }, (_, index) => {
      const entry = readData(input, String(index));
      if (!isRecord(entry) || (frozen && !Object.isFrozen(entry))) {
        throw new SetError("review_mismatch");
      }
      const slot = slotSchema.parse(recordData(entry, 3));
      if (
        slot.documentSlot !== index + 1 ||
        documents.has(slot.documentId) ||
        versions.has(slot.documentVersionId)
      ) {
        throw new SetError("review_mismatch");
      }
      documents.add(slot.documentId);
      versions.add(slot.documentVersionId);
      return Object.freeze(slot);
    }),
  );
}

function readAttempt(input: unknown) {
  if (!isRecord(input) || !Object.isFrozen(input)) return undefined;
  try {
    const { owner, deadline, slots, history, ...identity } = recordData(
      input,
      10,
    );
    const checked = attemptIdentity.safeParse(identity);
    if (
      !checked.success ||
      typeof deadline !== "number" ||
      !Number.isFinite(deadline) ||
      !isFrozenStandardSigningHistory(history)
    ) {
      return undefined;
    }
    const cancellation = readPdfDrawingCancellation(owner);
    if (!cancellation) return undefined;
    const frozen = Object.freeze({
      ...checked.data,
      slots: readSlots(slots, true),
      history,
      deadline,
    });
    return { cancellation, frozen };
  } catch {
    return undefined;
  }
}

function clearanceCost(input: Input) {
  const { normalized, review, signal } = input;
  const checked = readPdfFieldSetForReview(normalized, review, "standard");
  const backgrounds = readSigningFieldBackgrounds(
    normalized,
    review,
    signal,
    "standard",
  );
  if (
    !checked ||
    !backgrounds ||
    readSigningFieldClearance({ normalized, review, signal }, "standard") !==
      false
  ) {
    throw new SetError("review_mismatch");
  }
  let bytes = 0;
  let pages = 0;
  let pixels = 0;
  let scratch = 0;
  for (const [index, document] of checked.normalized.documents.entries()) {
    const background = backgrounds[index];
    bytes += background.pdf.size;
    pages += document.pageCount;
    let documentPixels = 0;
    for (const [pageIndex, page] of document.pages.entries()) {
      const pagePixels = page.pixelWidth * page.pixelHeight;
      documentPixels += pagePixels;
      scratch = Math.max(
        scratch,
        10 * pagePixels + background.images[pageIndex].size,
      );
    }
    if (2 * documentPixels > pdfGeometryPixelsPerDocument) {
      throw new SetError("processing_limit");
    }
    pixels += 2 * documentPixels;
  }
  return { bytes, pages, pixels, scratch, checked };
}

/** Stage an independently checked complete set inside an authenticated service fence. */
export async function stageStandardSigningSet(
  writer: Writer,
  options: Options,
) {
  if (activeSet) return failure("processing_unavailable");
  const { attempt, runtime, current, open, clearance, render } = options;
  const parsed = readAttempt(attempt);
  if (!parsed || !runtime || typeof runtime !== "object") {
    return failure("review_mismatch");
  }
  const { cancellation: owner, frozen } = parsed;
  const result = Object.freeze({ success: true as const });
  const children: ReturnType<typeof createPdfDrawingCancellation>[] = [];
  const pending: CheckedSlot[] = [];
  const reads: Promise<Uint8Array<ArrayBuffer> | undefined>[] = [];
  const readBuffers = new Set<Uint8Array<ArrayBuffer>>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = true;

  function releaseProcess() {
    if (!running && activeSet === result) activeSet = undefined;
  }

  function cleanup() {
    clearTimeout(timer);
    stagedSets.delete(result);
    pending.length = 0;
    for (const bytes of readBuffers) {
      if (bytes.byteLength) {
        bytes.fill(0);
        structuredClone(bytes.buffer, { transfer: [bytes.buffer] });
      }
    }
    readBuffers.clear();
    for (const child of children) child.revoke();
    children.length = 0;
    releaseProcess();
  }

  const { revoke, retirementSignal, isRevoked } = owner;
  if (!owner.claim(cleanup)) return failure("processing_unavailable");
  activeSet = result;

  function isCurrent() {
    if (isRevoked()) return false;
    try {
      if (performance.now() < frozen.deadline) {
        const live = current();
        if (
          isRecord(live) &&
          readData(live, "attempt") === attempt &&
          readData(live, "runtime") === runtime &&
          !isRevoked() &&
          performance.now() < frozen.deadline
        ) {
          return true;
        }
      }
    } catch {
      // A missing or invalid live authority projection retires the set.
    }
    revoke();
    return false;
  }

  function requireCurrent() {
    if (!isCurrent()) throw new SetError("processing_unavailable");
  }

  const guardedClearance: ReadbackOptions["clearance"] = async (
    request,
    signal,
  ) => {
    requireCurrent();
    const observation = await clearance(request, signal, runtime);
    // Let the receiving checker clear transferred surfaces on retirement.
    if (!isCurrent()) revoke();
    return observation;
  };
  const guardedRender: ReadbackOptions["render"] = async (request, signal) => {
    requireCurrent();
    const observation = await render(request, signal);
    if (!isCurrent()) revoke();
    return observation;
  };

  let complete = false;
  try {
    requireCurrent();
    timer = setTimeout(
      revoke,
      Math.min(2_147_483_647, Math.ceil(frozen.deadline - performance.now())),
    );
    const selected = readSlots(options.slots);
    if (JSON.stringify(frozen.slots) !== JSON.stringify(selected)) {
      return failure("review_mismatch");
    }
    const limits = readMarkWriterBudget(options.budget);
    let clearanceBytes = options.remainingClearanceBytes;
    let renderPages = options.remainingRenderPages;
    let pixels = options.remainingPixels;
    const { reservedProcessBytes } = options;
    if (
      !limits?.success ||
      !Number.isSafeInteger(clearanceBytes) ||
      clearanceBytes < 0 ||
      clearanceBytes > maxClearanceBytes ||
      !Number.isSafeInteger(renderPages) ||
      renderPages < 0 ||
      renderPages > maxRenderPages ||
      !Number.isSafeInteger(pixels) ||
      pixels < 0 ||
      pixels > pdfGeometryPixelsPerSet ||
      !Number.isSafeInteger(reservedProcessBytes) ||
      reservedProcessBytes < 0 ||
      reservedProcessBytes > maxProcessBytes
    ) {
      return failure("processing_limit");
    }

    const residual = limits.data;
    residual.remainingWorkingBytes = Math.min(
      residual.remainingWorkingBytes,
      maxProcessBytes - reservedProcessBytes,
    );
    async function load(
      slot: StandardSigningSlot,
      phase: Selection["phase"],
      remainingWorkingBytes: number,
    ) {
      requireCurrent();
      if (remainingWorkingBytes <= 0) throw new SetError("processing_limit");
      const child = createPdfDrawingCancellation();
      const { signal } = child;
      const childOwner = readPdfDrawingCancellation(signal);
      childOwner?.retirementSignal.addEventListener("abort", revoke, {
        once: true,
      });
      children.push(child);
      let available = true;
      let reopening: ReturnType<Selection["reopen"]> | undefined;
      const reopen: Selection["reopen"] = (input, openSlot) => {
        requireCurrent();
        if (!available || reopening || input.signal !== signal) {
          throw new SetError("review_mismatch");
        }
        reopening = openStandardReviewRenditionSet(input, openSlot, {
          requireCurrent,
          reserve({ bytes, pages, documents, largestFrame }) {
            requireCurrent();
            const objects = 2 * documents + 3 * pages;
            const streams = 2 * pages;
            const operators = 7 * pages;
            // The encoded PDF bounds its combined raw stream bytes. Keep
            // the reopened set, frame, decode and parser scratch reserved.
            if (
              bytes > residual.remainingSetBytes ||
              pages > residual.remainingSetPages ||
              objects > residual.remainingSetObjects ||
              streams > residual.remainingSetStreams ||
              bytes > residual.remainingSetStreamBytes ||
              operators > residual.remainingSetOperators ||
              bytes + 8 * largestFrame > remainingWorkingBytes ||
              pages > pixels
            ) {
              throw new ReviewRenditionError("processing_limit");
            }
            residual.remainingSetBytes -= bytes;
            residual.remainingSetPages -= pages;
            residual.remainingSetObjects -= objects;
            residual.remainingSetStreams -= streams;
            residual.remainingSetStreamBytes -= bytes;
            residual.remainingSetOperators -= operators;
            return pixels;
          },
          spendPixels(used) {
            pixels -= used;
          },
        });
        void reopening.catch(() => {});
        return reopening;
      };
      let opened: Awaited<ReturnType<Options["open"]>>;
      try {
        opened = await open(
          Object.freeze({
            attempt,
            slot,
            phase,
            signal,
            remainingWorkingBytes,
            reopen,
          }),
        );
      } finally {
        available = false;
        // An adapter can fail while a bounded reopen is still in progress.
        await reopening?.catch(() => undefined);
      }
      requireCurrent();
      const normalized = await reopening;
      requireCurrent();
      if (
        !normalized ||
        !isRecord(opened) ||
        readData(opened, "attempt") !== attempt
      ) {
        throw new SetError("review_mismatch");
      }
      const input = readData(opened, "input");
      if (!isRecord(input) || !Object.isFrozen(input)) {
        throw new SetError("review_mismatch");
      }
      const { signal: observed, normalized: bound } = recordData(input, 8);
      if (observed !== signal || normalized !== bound) {
        throw new SetError("review_mismatch");
      }
      return opened.input;
    }

    let approval: string | undefined;
    function approve(binding: string) {
      approval ??= binding;
      return approval === binding;
    }

    async function write(slot: StandardSigningSlot) {
      const source = await load(slot, "write", residual.remainingWorkingBytes);
      requireCurrent();
      const cost = clearanceCost(source);
      const page = cost.checked.normalized.documents[slot.documentSlot - 1];
      if (!page) throw new SetError("review_mismatch");
      const pairPixels =
        2 *
        page.pages.reduce(
          (sum, entry) => sum + entry.pixelWidth * entry.pixelHeight,
          0,
        );
      // Both T218 clearance passes visit the entire reopened set. T203
      // separately visits the exact slot with its independent page pairs.
      if (
        2 * cost.bytes > clearanceBytes ||
        2 * (cost.pages + page.pageCount) > renderPages ||
        2 * cost.pixels + pairPixels > pixels
      ) {
        throw new SetError("processing_limit");
      }
      clearanceBytes -= cost.bytes;
      renderPages -= cost.pages;
      pixels -= cost.pixels;
      const metadataBytes =
        4_096 +
        512 * page.pageCount +
        256 * cost.checked.review.plan.fields.length;
      const workingBytes = residual.remainingWorkingBytes - metadataBytes;
      let approvalBytes = 0;
      let candidateBytes = 0;
      requireCurrent();
      const job = createStandardSigningCandidateJob(writer, source, {
        frozen,
        approve,
        requireCurrent,
        measureCandidate(bytes) {
          candidateBytes = bytes;
        },
        reserveApprovalWorkingBytes(bytes) {
          approvalBytes = bytes;
          return cost.bytes + cost.scratch + bytes <= workingBytes;
        },
      });
      if (!job.success) return job;
      const handoff = await job.write({
        ...slot,
        budget: {
          ...residual,
          remainingWorkingBytes: workingBytes - approvalBytes,
        },
        clearance: {
          budget: {
            remainingSetBytes: cost.bytes,
            remainingSetPages: cost.pages,
            remainingSetPixels: cost.pixels,
          },
          render: guardedClearance,
        },
      });
      if (!handoff.success) return handoff;
      return {
        success: true as const,
        handoff,
        costBytes: cost.bytes,
        candidateBytes,
        metadataBytes,
      };
    }

    for (const slot of selected) {
      const built = await write(slot);
      if (!built.success) return built;
      // Let native digest callbacks release their input copies before readback.
      await setImmediate();
      requireCurrent();
      const { handoff, costBytes, candidateBytes, metadataBytes } = built;
      const remainingWorkingBytes =
        residual.remainingWorkingBytes - metadataBytes;
      const independent = await load(
        slot,
        "readback",
        remainingWorkingBytes - costBytes - candidateBytes,
      );
      requireCurrent();
      const cost = clearanceCost(independent);
      if (cost.bytes > clearanceBytes) return failure("processing_limit");
      const checked = await checkStandardSigningCandidate(
        handoff,
        independent,
        {
          ...slot,
          frozen,
          requireCurrent,
          runtime,
          deadline: frozen.deadline,
          budget: { ...residual, remainingWorkingBytes },
          remainingRenderPages: renderPages,
          remainingRenderPixels: pixels,
          clearance: guardedClearance,
          render: guardedRender,
        },
      );
      if (!checked.success) return checked;
      requireCurrent();
      const evidence = takeCheckedStandardSigningCandidate(checked, runtime);
      requireCurrent();
      if (
        !evidence ||
        evidence.pixels.documentSlot !== slot.documentSlot ||
        evidence.pixels.documentId !== slot.documentId ||
        evidence.pixels.documentVersionId !== slot.documentVersionId ||
        isPdfJobAborted(evidence.retirementSignal) ||
        isPdfJobAborted(evidence.sourceRetirementSignal)
      ) {
        return failure("review_mismatch");
      }

      const { pdf, coverage, pixels: proof, usage } = evidence;
      if (usage.bytes !== candidateBytes) return failure("review_mismatch");
      const retainedBytes = 2 * usage.bytes + metadataBytes;
      if (retainedBytes > residual.remainingWorkingBytes) {
        return failure("processing_limit");
      }
      residual.remainingSetBytes -= usage.bytes;
      residual.remainingSetPages -= usage.pages;
      residual.remainingSetObjects -= usage.objects;
      residual.remainingSetStreams -= usage.streams;
      residual.remainingSetStreamBytes -= usage.streamBytes;
      residual.remainingSetOperators -= usage.operators;
      // Reserve the staged Blob and at most one consumer read per slot.
      residual.remainingWorkingBytes -= retainedBytes;
      clearanceBytes -= cost.bytes;
      renderPages -= usage.renderPages;
      pixels -= usage.renderPixels;
      pending.push(Object.freeze({ pdf, coverage, pixels: proof, usage }));
      await setImmediate();
      requireCurrent();
    }

    requireCurrent();
    async function consumeSet(
      expectedAttempt: object,
      expectedRuntime: object,
      consume: ConsumeSet,
    ) {
      stagedSets.delete(result);
      if (
        expectedAttempt !== attempt ||
        expectedRuntime !== runtime ||
        !isCurrent()
      ) {
        revoke();
        return false;
      }
      running = true;
      try {
        const slots = Object.freeze(
          pending.map(({ coverage, pixels, usage }, index) => {
            let read = false;
            return Object.freeze({
              coverage,
              pixels,
              usage,
              readPdf() {
                if (read || !isCurrent()) return Promise.resolve(undefined);
                read = true;
                const reading = (async () => {
                  const pdf = pending[index].pdf;
                  const bytes = new Uint8Array(await pdf.arrayBuffer());
                  if (!isCurrent()) {
                    bytes.fill(0);
                    return undefined;
                  }
                  readBuffers.add(bytes);
                  return bytes;
                })();
                void reading.catch(revoke);
                reads.push(reading);
                return reading;
              },
            });
          }),
        );
        await consume(
          Object.freeze({
            attemptId: frozen.attemptId,
            journalHead: frozen.journalHead,
            slots,
            retirementSignal,
            isCurrent,
          }),
        );
        return isCurrent();
      } finally {
        revoke();
        await Promise.allSettled(reads);
        reads.length = 0;
        running = false;
        releaseProcess();
      }
    }
    stagedSets.set(result, consumeSet);
    complete = true;
    return result;
  } catch (error) {
    return failure(
      error instanceof SetError ||
        error instanceof ReviewRenditionError ||
        error instanceof PdfNormalizedReopenError
        ? error.code === "verification_failed"
          ? "review_mismatch"
          : error.code
        : "processing_unavailable",
    );
  } finally {
    running = false;
    if (!complete) {
      revoke();
      releaseProcess();
    }
  }
}

/** Consume a complete set once through a revocable private lease. */
export function readStagedStandardSigningSet(
  result: object,
  attempt: object,
  runtime: object,
  consume: ConsumeSet,
) {
  return stagedSets.get(result)?.(attempt, runtime, consume);
}
