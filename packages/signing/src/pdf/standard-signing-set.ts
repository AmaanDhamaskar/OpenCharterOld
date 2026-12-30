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
}>;
type Options = Readonly<{
  attempt: Attempt;
  runtime: object;
  current: () => Readonly<{ attempt: Attempt; runtime: object }> | undefined;
  slots: readonly StandardSigningSlot[];
  budget: unknown;
  remainingClearanceBytes: number;
  remainingRenderPages: number;
  remainingRenderPixels: number;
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
const maxRenderPages = (clearancePasses + 1) * pdfProcessingLimits.pagesPerSet;
type StagedSet = Readonly<{
  attemptId: string;
  journalHead: string;
  slots: readonly CheckedSlot[];
  retirementSignal: AbortSignal;
  isCurrent: () => boolean;
}>;
let activeSet: object | undefined;
const stagedSets = new WeakMap<
  object,
  (attempt: object, runtime: object) => StagedSet | undefined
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
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = true;

  function releaseProcess() {
    if (!running && activeSet === result) activeSet = undefined;
  }

  function cleanup() {
    clearTimeout(timer);
    stagedSets.delete(result);
    pending.length = 0;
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

  async function load(
    slot: StandardSigningSlot,
    phase: Selection["phase"],
    remainingWorkingBytes: number,
  ) {
    requireCurrent();
    if (remainingWorkingBytes <= 0) throw new SetError("processing_limit");
    const child = createPdfDrawingCancellation();
    const signal = child.signal;
    const childOwner = readPdfDrawingCancellation(signal);
    childOwner?.retirementSignal.addEventListener("abort", revoke, {
      once: true,
    });
    children.push(child);
    const opened = await open(
      Object.freeze({ attempt, slot, phase, signal, remainingWorkingBytes }),
    );
    requireCurrent();
    if (!isRecord(opened) || readData(opened, "attempt") !== attempt) {
      throw new SetError("review_mismatch");
    }
    const input = readData(opened, "input");
    if (!isRecord(input) || !Object.isFrozen(input)) {
      throw new SetError("review_mismatch");
    }
    const { signal: observed } = recordData(input, 8);
    if (observed !== signal) throw new SetError("review_mismatch");
    return opened.input;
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
    let renderPixels = options.remainingRenderPixels;
    const { reservedProcessBytes } = options;
    if (
      !limits?.success ||
      !Number.isSafeInteger(clearanceBytes) ||
      clearanceBytes < 0 ||
      clearanceBytes > maxClearanceBytes ||
      !Number.isSafeInteger(renderPages) ||
      renderPages < 0 ||
      renderPages > maxRenderPages ||
      !Number.isSafeInteger(renderPixels) ||
      renderPixels < 0 ||
      renderPixels > pdfGeometryPixelsPerSet ||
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
    let approval: string | undefined;
    function approve(binding: string) {
      approval ??= binding;
      return approval === binding;
    }

    async function write(slot: StandardSigningSlot) {
      const source = await load(slot, "write", residual.remainingWorkingBytes);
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
        2 * cost.pages + page.pageCount > renderPages ||
        2 * cost.pixels + pairPixels > renderPixels
      ) {
        throw new SetError("processing_limit");
      }
      clearanceBytes -= cost.bytes;
      renderPages -= cost.pages;
      renderPixels -= cost.pixels;
      const metadataBytes =
        4_096 +
        512 * page.pageCount +
        256 * cost.checked.review.plan.fields.length;
      const workingBytes = residual.remainingWorkingBytes - metadataBytes;
      let approvalBytes = 0;
      let candidateBytes = 0;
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
          remainingRenderPixels: renderPixels,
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

      const { pdf, coverage, pixels, usage } = evidence;
      if (usage.bytes !== candidateBytes) return failure("review_mismatch");
      residual.remainingSetBytes -= usage.bytes;
      residual.remainingSetPages -= usage.pages;
      residual.remainingSetObjects -= usage.objects;
      residual.remainingSetStreams -= usage.streams;
      residual.remainingSetStreamBytes -= usage.streamBytes;
      residual.remainingSetOperators -= usage.operators;
      residual.remainingWorkingBytes -= usage.bytes + metadataBytes;
      clearanceBytes -= cost.bytes;
      renderPages -= usage.renderPages;
      renderPixels -= usage.renderPixels;
      pending.push(Object.freeze({ pdf, coverage, pixels, usage }));
      await setImmediate();
      requireCurrent();
    }

    requireCurrent();
    stagedSets.set(result, (expectedAttempt, expectedRuntime) => {
      stagedSets.delete(result);
      if (
        expectedAttempt !== attempt ||
        expectedRuntime !== runtime ||
        !isCurrent()
      ) {
        revoke();
        return undefined;
      }
      const slots = Object.freeze(pending.splice(0));
      return Object.freeze({
        attemptId: frozen.attemptId,
        journalHead: frozen.journalHead,
        slots,
        retirementSignal,
        isCurrent,
      });
    });
    complete = true;
    return result;
  } catch (error) {
    return failure(
      error instanceof SetError ? error.code : "processing_unavailable",
    );
  } finally {
    running = false;
    if (!complete) {
      revoke();
      releaseProcess();
    }
  }
}

/** Consume a complete set once and pass retirement on to its private holder. */
export function readStagedStandardSigningSet(
  result: object,
  attempt: object,
  runtime: object,
) {
  return stagedSets.get(result)?.(attempt, runtime);
}
