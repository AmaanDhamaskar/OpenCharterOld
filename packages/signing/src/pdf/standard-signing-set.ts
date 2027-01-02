// SPDX-License-Identifier: AGPL-3.0-or-later

import { setImmediate } from "node:timers/promises";
import { types } from "node:util";
import { z } from "zod";
import { envelopePlanLimits } from "../envelope-plan.ts";
import { grantOcfIdMaxLength } from "../grant-signing-coverage.ts";
import {
  isRecord,
  readData,
  snapshot,
} from "../review-commitment-projections.ts";
import { recordData } from "../sealed/browser-data.ts";
import { readPdfFieldSetForReview } from "./field-coordinates.ts";
import type { GrantSigningSource } from "./grant-instrument-fields.ts";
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
  signingFieldClearanceScratchBytes,
} from "./signing-field-clearance.ts";
import { PdfNormalizedReopenError } from "./normalized-reopen.ts";
import {
  openStandardReviewRenditionSet,
  releaseStandardReviewRenditionSet,
} from "./review-rendition-set.ts";
import { ReviewRenditionError } from "./review-rendition.ts";
import { readMarkWriterBudget } from "./signing-mark-writer-document.ts";
import {
  createGrantSigningCandidateJob,
  createStandardSigningCandidateJob,
} from "./standard-signing-candidate.ts";
import {
  isFrozenStandardSigningHistory,
  type FrozenStandardSigningReview,
  type StandardSigningSlot,
} from "./standard-signing-mark-drawing.ts";
import {
  reserveStandardSigningProcess,
  standardSigningProcessLimitBytes,
} from "./standard-signing-process.ts";
import {
  checkGrantSigningCandidate,
  checkStandardSigningCandidate,
  takeCheckedGrantSigningCandidate,
  takeCheckedStandardSigningCandidate,
} from "./standard-signing-readback.ts";
import { PDF_FLATE_FIXED_WORKING_BYTES } from "./streams.ts";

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
type GrantAttempt = Attempt & Readonly<{ selectedOrigin: unknown }>;
type Selection<A extends Attempt> = Readonly<{
  attempt: A;
  slot: StandardSigningSlot;
  phase: "write" | "readback";
  signal: AbortSignal;
  remainingWorkingBytes: number;
  reopen: (
    input: Parameters<typeof openStandardReviewRenditionSet>[0],
    openSlot: Parameters<typeof openStandardReviewRenditionSet>[1],
  ) => ReturnType<typeof openStandardReviewRenditionSet>;
}>;
type Options<A extends Attempt = Attempt, Source = Input> = Readonly<{
  attempt: A;
  runtime: object;
  current: () => Readonly<{ attempt: A; runtime: object }> | undefined;
  slots: readonly StandardSigningSlot[];
  budget: unknown;
  remainingClearanceBytes: number;
  remainingRenderPages: number;
  remainingPixels: number;
  reservedProcessBytes: number;
  open: (
    selection: Selection<A>,
  ) => Promise<Readonly<{ attempt: A; input: Source }>>;
  clearance: (
    ...args: [...Parameters<ReadbackOptions["clearance"]>, runtime: object]
  ) => Promise<unknown>;
  render: ReadbackOptions["render"];
}>;

type SourceBinding = Pick<Input, "normalized" | "review" | "signal">;
type FrozenAttempt = Omit<Attempt, "owner">;
type Cancellation = NonNullable<ReturnType<typeof readPdfDrawingCancellation>>;
type ParsedAttempt<Frozen> = Readonly<{
  cancellation: Cancellation;
  frozen: Frozen;
}>;
type CandidateConstraints = NonNullable<
  Parameters<typeof createStandardSigningCandidateJob>[2]
>;
type CandidatePipeline<Source, Frozen extends FrozenAttempt> = Readonly<{
  create: (
    writer: Writer,
    input: Source,
    constraints: CandidateConstraints & Readonly<{ frozen: Frozen }>,
  ) => ReturnType<typeof createStandardSigningCandidateJob>;
  check: (
    handoff: object,
    input: Source,
    options: ReadbackOptions & Readonly<{ frozen: Frozen }>,
  ) => ReturnType<typeof checkStandardSigningCandidate>;
  take: typeof takeCheckedStandardSigningCandidate;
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
const clearancePasses = 2 * pdfProcessingLimits.documents;
const maxClearanceBytes = clearancePasses * pdfProcessingLimits.bytesPerSet;
const maxRenderPages = (clearancePasses + 2) * pdfProcessingLimits.pagesPerSet;
type PdfTransferSource = Readonly<{
  byteLength: number;
  byteAt: (offset: number) => number | undefined;
}>;
type PdfTransfer = (
  source: PdfTransferSource,
  retirementSignal: AbortSignal,
) => void | Promise<void>;
type LeasedSlot = Omit<CheckedSlot, "pdf"> &
  Readonly<{
    transferPdf: (transfer: PdfTransfer) => Promise<boolean>;
  }>;
type StagedSet = Readonly<{
  attemptId: string;
  journalHead: string;
  slots: readonly LeasedSlot[];
  retirementSignal: AbortSignal;
  isCurrent: () => boolean;
}>;
type ConsumeSet = (set: StagedSet) => void | Promise<void>;
const leasedSets = new WeakMap<
  object,
  Readonly<{
    set: StagedSet;
    attempt: NonNullable<ReturnType<typeof readAttempt>>["frozen"];
    runtime: object;
    grantBinding?: string;
    partyBinding?: string;
    remainingWorkingBytes: number;
  }>
>();
const stagedSets = new WeakMap<
  object,
  (attempt: object, runtime: object, consume: ConsumeSet) => Promise<boolean>
>();

const stagedGrantSets = new WeakMap<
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

/** Reserve resident staging and both Node Blob read copies for an overlapping transfer. */
export function reserveStandardSigningPdfWorkingBytes(
  remaining: number,
  pdfBytes: number,
  metadataBytes: number,
) {
  const required = 3 * pdfBytes + metadataBytes;
  return required <= remaining ? remaining - required : undefined;
}

function clearTransferBytes(bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.byteLength) {
    bytes.fill(0);
    structuredClone(bytes.buffer, { transfer: [bytes.buffer] });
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

function freezeSnapshot(value: unknown): unknown {
  if (value !== null && typeof value === "object") {
    if (ArrayBuffer.isView(value)) throw new SetError("review_mismatch");
    Object.values(value).forEach(freezeSnapshot);
    Object.freeze(value);
  }
  return value;
}

const originStringLimits = new Map(
  ["transactionId", "securityId", "issuerId", "stakeholderId"].map((key) => [
    key,
    grantOcfIdMaxLength,
  ]),
);

function readAttempt(input: unknown, grant = false) {
  if (!isRecord(input) || !Object.isFrozen(input)) return undefined;
  try {
    const { owner, deadline, slots, history, selectedOrigin, ...identity } =
      recordData(input, grant ? 11 : 10);
    const checked = attemptIdentity.safeParse(identity);
    if (
      !checked.success ||
      typeof deadline !== "number" ||
      !Number.isFinite(deadline) ||
      (!grant && !isFrozenStandardSigningHistory(history))
    ) {
      return undefined;
    }
    const cancellation = readPdfDrawingCancellation(owner);
    if (!cancellation) return undefined;
    const frozen = Object.freeze({
      ...checked.data,
      slots: readSlots(slots, true),
      history: grant
        ? freezeSnapshot(
            snapshot(history, 0, {
              remainingVisits: 8_192,
              allowBooleans: true,
              maxArrayLength: envelopePlanLimits.recipients,
              maxStringLength: 64,
            }),
          )
        : history,
      deadline,
    });
    return { cancellation, frozen, selectedOrigin };
  } catch {
    return undefined;
  }
}

function readGrantAttempt(input: GrantAttempt) {
  const parsed = readAttempt(input, true);
  if (!parsed) return undefined;
  try {
    return {
      cancellation: parsed.cancellation,
      frozen: Object.freeze({
        ...parsed.frozen,
        selectedOrigin: freezeSnapshot(
          snapshot(parsed.selectedOrigin, 0, {
            remainingVisits: 128,
            maxStringLength: 256,
            stringLimits: originStringLimits,
          }),
        ),
      }),
    };
  } catch {
    return undefined;
  }
}

function clearanceCost(input: SourceBinding) {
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
  let streamBytes = 0;
  let scratch = 0;
  for (const [index, document] of checked.normalized.documents.entries()) {
    const background = backgrounds[index];
    bytes += background.pdf.size;
    pages += document.pageCount;
    let documentPixels = 0;
    for (const [pageIndex, page] of document.pages.entries()) {
      const pagePixels = page.pixelWidth * page.pixelHeight;
      documentPixels += pagePixels;
      const imageBytes = background.images[pageIndex].size;
      streamBytes += imageBytes;
      scratch = Math.max(
        scratch,
        signingFieldClearanceScratchBytes(pagePixels, imageBytes),
      );
    }
    if (2 * documentPixels > pdfGeometryPixelsPerDocument) {
      throw new SetError("processing_limit");
    }
    pixels += 2 * documentPixels;
  }
  return {
    bytes,
    pages,
    pixels,
    streams: pages,
    streamBytes,
    scratch,
    checked,
  };
}

/** Stage an independently checked complete set inside an authenticated service fence. */
export function stageStandardSigningSet(writer: Writer, options: Options) {
  return stageSigningSet(writer, options, readAttempt, {
    create: createStandardSigningCandidateJob,
    check: checkStandardSigningCandidate,
    take: takeCheckedStandardSigningCandidate,
  });
}

/** Stage the grant under a private v2 attempt and independent per-phase loads. */
export function stageGrantSigningSet(
  writer: Writer,
  options: Options<GrantAttempt, GrantSigningSource>,
) {
  return stageSigningSet(
    writer,
    options,
    readGrantAttempt,
    {
      create: createGrantSigningCandidateJob,
      check: checkGrantSigningCandidate,
      take: takeCheckedGrantSigningCandidate,
    },
    true,
  );
}

async function stageSigningSet<
  A extends Attempt,
  Source extends SourceBinding,
  Frozen extends FrozenAttempt,
>(
  writer: Writer,
  options: Options<A, Source>,
  parse: (attempt: A) => ParsedAttempt<Frozen> | undefined,
  pipeline: CandidatePipeline<Source, Frozen>,
  grant = false,
) {
  const { attempt, runtime, current, open, clearance, render } = options;
  const releaseReservation = reserveStandardSigningProcess();
  if (!releaseReservation) return failure("processing_unavailable");
  const parsed = parse(attempt);
  if (!parsed || !runtime || typeof runtime !== "object") {
    releaseReservation();
    return failure("review_mismatch");
  }
  const { cancellation: owner, frozen } = parsed;
  const custody = grant ? stagedGrantSets : stagedSets;

  const result = Object.freeze({ success: true as const });
  const children: ReturnType<typeof createPdfDrawingCancellation>[] = [];
  const pending: CheckedSlot[] = [];
  const transferBuffers = new Set<Uint8Array<ArrayBuffer>>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = true;

  function releaseProcess() {
    if (!running) releaseReservation?.();
  }

  function cleanup() {
    clearTimeout(timer);
    custody.delete(result);
    pending.length = 0;
    for (const bytes of transferBuffers) clearTransferBytes(bytes);
    transferBuffers.clear();
    for (const child of children) child.revoke();
    children.length = 0;
    releaseProcess();
  }

  const { revoke, retirementSignal, isRevoked } = owner;
  if (!owner.claim(cleanup)) {
    releaseReservation();
    return failure("processing_unavailable");
  }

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
      reservedProcessBytes > standardSigningProcessLimitBytes
    ) {
      return failure("processing_limit");
    }

    const residual = limits.data;
    residual.remainingWorkingBytes = Math.min(
      residual.remainingWorkingBytes,
      standardSigningProcessLimitBytes - reservedProcessBytes,
    );
    function reserveObjects(objects: number) {
      requireCurrent();
      if (objects > residual.remainingSetObjects) return false;
      residual.remainingSetObjects -= objects;
      return true;
    }

    function reserveClearance({
      bytes,
      streams,
      streamBytes,
    }: ReturnType<typeof clearanceCost>) {
      if (
        bytes > clearanceBytes ||
        streams > residual.remainingSetStreams ||
        streamBytes > residual.remainingSetStreamBytes
      ) {
        throw new SetError("processing_limit");
      }
      clearanceBytes -= bytes;
      residual.remainingSetStreams -= streams;
      residual.remainingSetStreamBytes -= streamBytes;
    }

    async function withInput<T>(
      slot: StandardSigningSlot,
      phase: Selection<A>["phase"],
      remainingWorkingBytes: number,
      use: (input: Source) => Promise<T>,
    ): Promise<T> {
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
      let reopening: ReturnType<Selection<A>["reopen"]> | undefined;
      const reopen: Selection<A>["reopen"] = (input, openSlot) => {
        if (
          !available ||
          !isRecord(input) ||
          readData(input, "signal") !== signal
        ) {
          throw new SetError("review_mismatch");
        }
        available = false;
        requireCurrent();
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
              bytes + 8 * largestFrame + PDF_FLATE_FIXED_WORKING_BYTES >
                remainingWorkingBytes ||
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
      let normalized: Awaited<ReturnType<Selection<A>["reopen"]>> | undefined;
      try {
        let opened: Awaited<ReturnType<Options<A, Source>["open"]>>;
        let outstanding: ReturnType<Selection<A>["reopen"]> | undefined;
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
          outstanding = reopening;
          reopening = undefined;
          // Drain even on an adapter failure before releasing the registration.
          normalized = await outstanding?.catch(() => undefined);
        }
        requireCurrent();
        await outstanding;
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
        const { signal: observed, normalized: bound } = recordData(
          input,
          grant ? 10 : 8,
        );
        if (observed !== signal || normalized !== bound) {
          throw new SetError("review_mismatch");
        }
        return await use(opened.input);
      } finally {
        if (normalized) releaseStandardReviewRenditionSet(normalized, signal);
      }
    }

    let approval: string | undefined;
    let partyBinding: string | undefined;
    function approve(binding: string, parties?: string) {
      if (approval === undefined) {
        approval = binding;
        partyBinding = parties;
      }
      return approval === binding && partyBinding === parties;
    }

    function write(slot: StandardSigningSlot) {
      return withInput(
        slot,
        "write",
        residual.remainingWorkingBytes,
        async (source) => {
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
          reserveClearance(cost);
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
          const job = pipeline.create(writer, source, {
            frozen,
            approve,
            requireCurrent,
            reserveObjects,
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
            backgroundBytes: page.byteLength,
            candidateBytes,
            metadataBytes,
          };
        },
      );
    }

    for (const slot of selected) {
      const built = await write(slot);
      if (!built.success) return built;
      // Let native digest callbacks release their input copies before readback.
      await setImmediate();
      requireCurrent();
      const { handoff, backgroundBytes, candidateBytes, metadataBytes } = built;
      const remainingWorkingBytes =
        residual.remainingWorkingBytes - metadataBytes;
      const accepted = await withInput(
        slot,
        "readback",
        remainingWorkingBytes - backgroundBytes - candidateBytes,
        async (independent) => {
          requireCurrent();
          reserveClearance(clearanceCost(independent));
          const checked = await pipeline.check(handoff, independent, {
            ...slot,
            frozen,
            requireCurrent,
            reserveObjects,
            runtime,
            deadline: frozen.deadline,
            budget: { ...residual, remainingWorkingBytes },
            remainingRenderPages: renderPages,
            remainingRenderPixels: pixels,
            clearance: guardedClearance,
            render: guardedRender,
          });
          if (!checked.success) return checked;
          requireCurrent();
          const evidence = pipeline.take(checked, runtime);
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
          return { success: true as const, evidence };
        },
      );
      if (!accepted.success) return accepted;
      requireCurrent();

      const { pdf, coverage, pixels: proof, usage } = accepted.evidence;
      if (usage.bytes !== candidateBytes) return failure("review_mismatch");
      const remainingAfterTransfer = reserveStandardSigningPdfWorkingBytes(
        residual.remainingWorkingBytes,
        usage.bytes,
        metadataBytes,
      );
      if (remainingAfterTransfer === undefined) {
        return failure("processing_limit");
      }
      residual.remainingSetBytes -= usage.bytes;
      residual.remainingSetPages -= usage.pages;
      residual.remainingSetStreams -= usage.streams;
      residual.remainingSetStreamBytes -= usage.streamBytes;
      residual.remainingSetOperators -= usage.operators;
      residual.remainingWorkingBytes = remainingAfterTransfer;
      renderPages -= usage.renderPages;
      pixels -= usage.renderPixels;
      pending.push(Object.freeze({ pdf, coverage, pixels: proof, usage }));
      await setImmediate();
      requireCurrent();
    }

    requireCurrent();
    const grantBinding = grant ? approval : undefined;
    if (grant && (!grantBinding || !partyBinding)) {
      return failure("review_mismatch");
    }
    async function consumeSet(
      expectedAttempt: object,
      expectedRuntime: object,
      consume: ConsumeSet,
    ) {
      custody.delete(result);
      if (
        expectedAttempt !== attempt ||
        expectedRuntime !== runtime ||
        !isCurrent()
      ) {
        revoke();
        return false;
      }
      running = true;
      let acceptingTransfers = true;
      const transfers: Promise<boolean>[] = [];
      try {
        const slots = Object.freeze(
          pending.map(({ coverage, pixels, usage }, index) => {
            let started = false;
            return Object.freeze({
              coverage,
              pixels,
              usage,
              transferPdf(transfer: PdfTransfer) {
                if (
                  started ||
                  !acceptingTransfers ||
                  !isCurrent() ||
                  typeof transfer !== "function"
                ) {
                  return Promise.resolve(false);
                }
                started = true;
                const transferring = (async () => {
                  const bytes = new Uint8Array(
                    await pending[index].pdf.arrayBuffer(),
                  );
                  try {
                    if (!isCurrent()) return false;
                    transferBuffers.add(bytes);
                    // The receiver gets a revocable reader without access
                    // to the transferable ArrayBuffer or the staged Blob.
                    const source = Object.freeze({
                      byteLength: bytes.byteLength,
                      byteAt(offset: number) {
                        return bytes.byteLength &&
                          Number.isSafeInteger(offset) &&
                          isCurrent()
                          ? bytes[offset]
                          : undefined;
                      },
                    });
                    await transfer(source, retirementSignal);
                    return isCurrent();
                  } finally {
                    transferBuffers.delete(bytes);
                    clearTransferBytes(bytes);
                  }
                })();
                void transferring.catch(revoke);
                transfers.push(transferring);
                return transferring;
              },
            });
          }),
        );
        const set = Object.freeze({
          attemptId: frozen.attemptId,
          journalHead: frozen.journalHead,
          slots,
          retirementSignal,
          isCurrent,
        });
        leasedSets.set(
          set,
          Object.freeze({
            set,
            attempt: frozen,
            runtime,
            remainingWorkingBytes: residual.remainingWorkingBytes,
            ...(grantBinding && { grantBinding, partyBinding }),
          }),
        );
        try {
          await consume(set);
        } finally {
          leasedSets.delete(set);
        }
        acceptingTransfers = false;
        const completed = await Promise.all(transfers);
        return completed.every(Boolean) && isCurrent();
      } finally {
        acceptingTransfers = false;
        revoke();
        await Promise.allSettled(transfers);
        transfers.length = 0;
        running = false;
        releaseProcess();
      }
    }
    custody.set(result, consumeSet);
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

/** The manifest may read these facts only inside the original live consumer. */
export function readLiveStandardSigningSet(lease: object) {
  const evidence = leasedSets.get(lease);
  return evidence && !evidence.grantBinding && evidence.set.isCurrent()
    ? evidence
    : undefined;
}

/** Consume a grant set only with the original attempt and eligible runtime. */
export function readStagedGrantSigningSet(
  result: object,
  attempt: object,
  runtime: object,
  consume: ConsumeSet,
) {
  return stagedGrantSets.get(result)?.(attempt, runtime, consume);
}

/** Resolve the checked instrument binding inside the original grant lease. */
export function readLiveGrantSigningSet(lease: object) {
  const evidence = leasedSets.get(lease);
  const grantBinding = evidence?.grantBinding;
  const partyBinding = evidence?.partyBinding;
  const attempt = evidence?.attempt;
  return evidence &&
    grantBinding &&
    partyBinding &&
    attempt &&
    "selectedOrigin" in attempt &&
    evidence.set.isCurrent()
    ? Object.freeze({ ...evidence, attempt, grantBinding, partyBinding })
    : undefined;
}
