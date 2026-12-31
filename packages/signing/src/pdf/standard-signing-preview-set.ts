// SPDX-License-Identifier: AGPL-3.0-or-later

import { setImmediate } from "node:timers/promises";
import { z } from "zod";
import { registerCheckedDraftDisplay } from "../draft/preview-display.ts";
import { isRecord, readData } from "../review-commitment-projections.ts";
import { boundedBytes, recordData } from "../sealed/browser-data.ts";
import { readPdfFieldSetForReview } from "./field-coordinates.ts";
import {
  createPdfDrawingCancellation,
  readPdfDrawingCancellation,
} from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { PdfNormalizedReopenError } from "./normalized-reopen.ts";
import {
  pdfGeometryPixelsPerDocument,
  pdfGeometryPixelsPerSet,
} from "./page-geometry.ts";
import {
  openStandardReviewRenditionSet,
  releaseStandardReviewRenditionSet,
} from "./review-rendition-set.ts";
import {
  readReviewRenditionSlot,
  ReviewRenditionError,
} from "./review-rendition.ts";
import {
  readSigningFieldBackgrounds,
  signingFieldClearanceScratchBytes,
  type RenderUnmarkedSigningPage,
} from "./signing-field-clearance.ts";
import {
  checkSigningMarkPixels,
  takeCheckedSigningMarkDisplay,
} from "./signing-mark-pixels.ts";
import {
  checkSigningMarkPreview,
  createStandardReopenedSigningMarkPreviewWriter,
} from "./signing-mark-writer.ts";
import {
  readMarkWriterBudget,
  type SigningMarkWriter,
} from "./signing-mark-writer-document.ts";
import {
  readStandardSigningPreviewAuthority,
  type PreviewAuthority,
  type PreviewSnapshot,
} from "./standard-signing-preview-authority.ts";
import {
  reserveStandardSigningProcess,
  standardSigningProcessLimitBytes,
} from "./standard-signing-process.ts";
import { PDF_FLATE_FIXED_WORKING_BYTES } from "./streams.ts";

type Bound = NonNullable<
  ReturnType<typeof readStandardSigningPreviewAuthority>
>;
type Slot = Bound["slots"][number];
type PixelOptions = Parameters<typeof checkSigningMarkPixels>[1];
type Display = NonNullable<ReturnType<typeof takeCheckedSigningMarkDisplay>>;
type DisplayHandoff = ReturnType<typeof registerCheckedDraftDisplay>;
type DisplayScope = NonNullable<ReturnType<DisplayHandoff["scope"]>>;
type DisplayRelease = Readonly<{ id: string; expiresAt: number }>;
type PendingDisplay = Display &
  Readonly<{ slot: Slot; releases: readonly DisplayRelease[] }>;
type Binding = Parameters<
  typeof createStandardReopenedSigningMarkPreviewWriter
>[1];
type Writer = Extract<
  ReturnType<typeof createStandardReopenedSigningMarkPreviewWriter>,
  { success: true }
>;
type WriteOptions = Parameters<Writer["write"]>[0];
type Usage = Parameters<NonNullable<WriteOptions["reserve"]>>[0];
type Rendition = Awaited<ReturnType<typeof openStandardReviewRenditionSet>>;
type Phase = "write" | "readback";
type ReleaseRequest = Readonly<{
  authority: PreviewAuthority;
  runtime: object;
  draftVersion: object;
  target: Slot;
  expected: Slot;
  phase: Phase;
  scope: "preview" | "clearance";
  signal: AbortSignal;
  deadline: number;
}>;
type AuthorizedRelease = Readonly<{
  id: string;
  request: ReleaseRequest;
  slot: Slot;
  expiresAt: number;
}>;
type ResourceJob = Readonly<{
  kind: "release" | "clearance" | "pixels";
  signal: AbortSignal;
  deadline: number;
}>;
type ShutdownRequest = Readonly<{
  job: ResourceJob;
  signal: AbortSignal;
  deadline: number;
}>;
type StartResource = (job: ResourceJob) => Promise<unknown>;
type Live = Readonly<{
  authority: PreviewAuthority;
  runtime: object;
  draftVersion: object;
}>;
type Options = Live &
  Readonly<{
    owner: AbortSignal;
    snapshot: PreviewSnapshot;
    current: () => Live | undefined;
    // The authority adapter verifies and atomically spends the committed
    // release. It handles metadata only and is independent of the byte loader.
    authorizeRelease: (request: ReleaseRequest) => Promise<unknown>;
    loadRelease: (
      receipt: AuthorizedRelease,
      job: ResourceJob,
    ) => Promise<unknown>;
    clearance: (
      ...args: [
        ...Parameters<RenderUnmarkedSigningPage>,
        runtime: object,
        job: ResourceJob,
      ]
    ) => Promise<unknown>;
    render: (
      ...args: [...Parameters<PixelOptions["render"]>, job: ResourceJob]
    ) => Promise<unknown>;
    // The qualified service supervisor independently stops this exact job,
    // then confirms release of its inputs, surfaces and runtime resources.
    shutdownResource: (request: ShutdownRequest) => Promise<unknown>;
    budget: unknown;
    remainingClearanceBytes: number;
    remainingRenderPages: number;
    remainingPixels: number;
    reservedProcessBytes: number;
  }>;

type ByteSource = Readonly<{
  byteLength: number;
  byteAt: (offset: number) => number | undefined;
}>;
type Transfer = (
  source: ByteSource,
  signal: AbortSignal,
) => void | Promise<void>;
type SlotLease = Readonly<{
  facts: Display["facts"];
  transferPdf: (transfer: Transfer) => Promise<boolean>;
}>;
type Consume = (
  lease: Readonly<{
    slots: readonly SlotLease[];
    display: DisplayHandoff;
    retirementSignal: AbortSignal;
    isCurrent: () => boolean;
  }>,
) => void | Promise<void>;

const resourceShutdownMilliseconds = 1_000;
const readBufferLength = Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  "byteLength",
)?.get;
const maximumClearancePasses = 2 * pdfProcessingLimits.documents;
const remainingWork = z.strictObject({
  bytes: z
    .int()
    .min(0)
    .max(maximumClearancePasses * pdfProcessingLimits.bytesPerSet),
  pages: z
    .int()
    .min(0)
    .max((maximumClearancePasses + 2) * pdfProcessingLimits.pagesPerSet),
  pixels: z.int().min(0).max(pdfGeometryPixelsPerSet),
  reserved: z.int().min(0).max(standardSigningProcessLimitBytes),
});
const releaseId = z
  .string()
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const staged = new WeakMap<
  object,
  (live: Live, consume: Consume) => Promise<boolean>
>();
const submissionLeases = new WeakMap<
  object,
  () =>
    | Readonly<{
        authority: PreviewAuthority;
        draftVersion: object;
        display: DisplayHandoff;
        scope: DisplayScope;
        isLiveAt: (wallTime: number, timestamp: number) => boolean;
      }>
    | undefined
>();
const spentReleaseIds = new Map<string, number>();

function spendRelease(id: string, expiresAt: number) {
  const now = performance.now();
  for (const [prior, expiry] of spentReleaseIds) {
    if (expiry <= now) spentReleaseIds.delete(prior);
  }
  if (
    expiresAt <= now ||
    spentReleaseIds.has(id) ||
    spentReleaseIds.size >= 4_096
  ) {
    return false;
  }
  spentReleaseIds.set(id, expiresAt);
  return true;
}

type Code = "processing_limit" | "processing_unavailable" | "review_mismatch";
class PreviewError extends Error {
  readonly code: Code;

  constructor(code: Code) {
    super(code);
    this.code = code;
  }
}
function fail<C extends string>(code: C) {
  return Object.freeze({ success: false as const, code });
}

function waitForRetirement<T>(work: Promise<T>, signal: AbortSignal) {
  let abort: (() => void) | undefined;
  const retired = new Promise<never>((_, reject) => {
    abort = () => reject(new PreviewError("processing_unavailable"));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
  return Promise.race([work, retired]).finally(() => {
    if (abort) signal.removeEventListener("abort", abort);
  });
}

function clearLateObservation(kind: ResourceJob["kind"], value: unknown) {
  if (kind === "release" || !isRecord(value)) return;
  const maximum = 4 * pdfProcessingLimits.renderPixels;
  const keys =
    kind === "clearance" ? ["rgba"] : ["backgroundRgba", "markedRgba"];
  for (const key of keys) {
    try {
      const bytes = readData(value, key);
      if (key === "rgba") {
        const view = boundedBytes(bytes, 1, maximum);
        if (
          view.byteOffset === 0 &&
          view.byteLength === view.buffer.byteLength
        ) {
          view.fill(0);
        }
      } else {
        const length: unknown = readBufferLength?.call(bytes);
        if (typeof length === "number" && length > 0 && length <= maximum) {
          new Uint8Array(bytes as ArrayBuffer).fill(0);
        }
      }
    } catch {
      // Opaque, detached or malformed results cannot supply owned pixels.
    }
  }
}

async function runPreviewResource(
  job: ResourceJob,
  start: StartResource,
  shutdown: Options["shutdownResource"],
) {
  if (job.signal.aborted) throw new PreviewError("processing_unavailable");
  const stop = new AbortController();
  let beginShutdown: (() => void) | undefined;
  let released = false;
  const retired = new Promise<never>((_, reject) => {
    beginShutdown = () => {
      const request = Object.freeze({
        job,
        signal: stop.signal,
        deadline: performance.now() + resourceShutdownMilliseconds,
      });
      const timer = setTimeout(
        () => stop.abort(),
        resourceShutdownMilliseconds,
      );
      void waitForRetirement(
        Promise.resolve().then(() => shutdown(request)),
        stop.signal,
      )
        .then((value) => {
          if (!isRecord(value)) return;
          const receipt = recordData(value, 2);
          if (
            receipt.request !== request ||
            receipt.released !== true ||
            stop.signal.aborted ||
            performance.now() >= request.deadline
          ) {
            return;
          }
          released = true;
          reject(new PreviewError("processing_unavailable"));
        })
        .catch(() => {
          // Keep the reservation until normal drain if cleanup is unconfirmed.
        })
        .finally(() => clearTimeout(timer));
    };
    job.signal.addEventListener("abort", beginShutdown, { once: true });
  });
  try {
    const work = start(job).then((value) => {
      if (!released) return value;
      clearLateObservation(job.kind, value);
      return undefined;
    });
    return await Promise.race([work, retired]);
  } finally {
    if (beginShutdown) job.signal.removeEventListener("abort", beginShutdown);
    stop.abort();
  }
}

function clearanceCost(binding: Binding) {
  const { normalized, review, signal } = binding;
  const checked = readPdfFieldSetForReview(normalized, review, "standard");
  const backgrounds = readSigningFieldBackgrounds(
    normalized,
    review,
    signal,
    "standard",
  );
  if (!checked || !backgrounds) throw new PreviewError("review_mismatch");
  let bytes = 0;
  let pages = 0;
  let pixels = 0;
  let streamBytes = 0;
  let scratch = 0;
  for (const [index, document] of checked.normalized.documents.entries()) {
    const background = backgrounds[index];
    bytes += background.pdf.size;
    pages += document.pageCount;
    let pagePixels = 0;
    for (const [pageIndex, page] of document.pages.entries()) {
      const count = page.pixelWidth * page.pixelHeight;
      const imageBytes = background.images[pageIndex].size;
      pagePixels += count;
      streamBytes += imageBytes;
      scratch = Math.max(
        scratch,
        signingFieldClearanceScratchBytes(count, imageBytes),
      );
    }
    if (2 * pagePixels > pdfGeometryPixelsPerDocument) {
      throw new PreviewError("processing_limit");
    }
    pixels += 2 * pagePixels;
  }
  return { bytes, pages, pixels, streamBytes, scratch, checked };
}

function clearBytes(bytes: Uint8Array<ArrayBuffer>) {
  if (!bytes.byteLength) return;
  bytes.fill(0);
  structuredClone(bytes.buffer, { transfer: [bytes.buffer] });
}

export async function stageStandardSigningPreviewSet(
  writer: SigningMarkWriter,
  options: Options,
) {
  const {
    authority,
    runtime,
    draftVersion,
    current,
    authorizeRelease,
    loadRelease,
    clearance,
    render,
    shutdownResource,
  } = options;
  if (
    !runtime ||
    typeof runtime !== "object" ||
    typeof shutdownResource !== "function"
  ) {
    return fail("processing_unavailable");
  }
  const owner = readPdfDrawingCancellation(options.owner);
  if (!owner) return fail("processing_unavailable");
  const releaseReservation = reserveStandardSigningProcess();
  if (!releaseReservation) return fail("processing_unavailable");

  const { revoke, isRevoked, retirementSignal, workSignal } = owner;
  const result = Object.freeze({ success: true as const });
  const pending: PendingDisplay[] = [];
  const buffers = new Set<Uint8Array<ArrayBuffer>>();
  const children: ReturnType<typeof createPdfDrawingCancellation>[] = [];
  let running = true;
  let outstanding = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let bound: Bound | undefined;

  function releaseProcess() {
    if (!running && outstanding === 0 && isRevoked()) releaseReservation?.();
  }

  // Caller-facing waits can retire before the owned resource work drains.
  function trackWork<T>(work: Promise<T>) {
    outstanding++;
    return work.finally(() => {
      outstanding--;
      releaseProcess();
    });
  }

  function cleanup() {
    staged.delete(result);
    clearTimeout(timer);
    bound?.retirement.removeEventListener("abort", revoke);
    bound = undefined;
    pending.length = 0;
    for (const bytes of buffers) clearBytes(bytes);
    buffers.clear();
    for (const child of children) child.revoke();
    children.length = 0;
    releaseProcess();
  }

  if (!owner.claim(cleanup)) {
    releaseReservation();
    return fail("processing_unavailable");
  }
  let deadline = 0;
  let expiresAt = 0;

  function matches(live: unknown) {
    return (
      isRecord(live) &&
      readData(live, "authority") === authority &&
      readData(live, "runtime") === runtime &&
      readData(live, "draftVersion") === draftVersion
    );
  }

  function isLive() {
    return (
      !isRevoked() && performance.now() < deadline && Date.now() < expiresAt
    );
  }

  function isCurrent() {
    if (isRevoked()) return false;
    try {
      if (isLive() && matches(current()) && isLive()) return true;
    } catch {
      // The trusted service could no longer assert the exact live authority.
    }
    revoke();
    return false;
  }

  function requireCurrent() {
    if (!isCurrent()) throw new PreviewError("processing_unavailable");
  }

  function useResource(
    kind: ResourceJob["kind"],
    signal: AbortSignal,
    start: StartResource,
  ) {
    requireCurrent();
    return runPreviewResource(
      Object.freeze({ kind, signal, deadline }),
      start,
      shutdownResource,
    );
  }

  let stagedComplete = false;
  try {
    if (!matches(current()) || isRevoked()) {
      return fail("processing_unavailable");
    }
    bound = readStandardSigningPreviewAuthority(
      authority,
      draftVersion,
      options.snapshot,
    );
    if (!bound) return fail("review_mismatch");
    const checked = bound;
    expiresAt = checked.expiresAt;
    deadline = Math.min(
      checked.session.deadline,
      performance.now() + (expiresAt - Date.now()),
      performance.now() + 20_000,
    );
    checked.retirement.addEventListener("abort", revoke, { once: true });
    requireCurrent();
    timer = setTimeout(revoke, Math.ceil(deadline - performance.now()));

    const limits = readMarkWriterBudget(options.budget);
    const allowance = remainingWork.safeParse({
      bytes: options.remainingClearanceBytes,
      pages: options.remainingRenderPages,
      pixels: options.remainingPixels,
      reserved: options.reservedProcessBytes,
    });
    if (!limits?.success || !allowance.success) return fail("processing_limit");
    const residual = limits.data;
    const work = allowance.data;
    residual.remainingWorkingBytes = Math.min(
      residual.remainingWorkingBytes,
      standardSigningProcessLimitBytes - work.reserved,
    );

    function charge({
      bytes,
      pages,
      objects,
      streams,
      streamBytes,
      operators,
    }: Usage) {
      if (
        bytes > residual.remainingSetBytes ||
        pages > residual.remainingSetPages ||
        objects > residual.remainingSetObjects ||
        streams > residual.remainingSetStreams ||
        streamBytes > residual.remainingSetStreamBytes ||
        operators > residual.remainingSetOperators
      ) {
        throw new PreviewError("processing_limit");
      }
      residual.remainingSetBytes -= bytes;
      residual.remainingSetPages -= pages;
      residual.remainingSetObjects -= objects;
      residual.remainingSetStreams -= streams;
      residual.remainingSetStreamBytes -= streamBytes;
      residual.remainingSetOperators -= operators;
    }

    function chargeRender(pages: number, pixels: number) {
      if (pages > work.pages || pixels > work.pixels) {
        throw new PreviewError("processing_limit");
      }
      work.pages -= pages;
      work.pixels -= pixels;
    }

    async function withReopened<T>(
      target: Slot,
      phase: Phase,
      workingBytes: number,
      releases: DisplayRelease[],
      use: (binding: Binding) => Promise<T>,
    ) {
      requireCurrent();
      const child = createPdfDrawingCancellation();
      children.push(child);
      const cancellation = readPdfDrawingCancellation(child.signal);
      if (!cancellation) throw new PreviewError("processing_unavailable");
      // Child cleanup on a failed check must allow that check to return its error.
      const { signal } = child;
      let normalized: Rendition | undefined;
      try {
        normalized = await openStandardReviewRenditionSet(
          {
            review: checked.review,
            verifiedAssignment: checked.verifiedAssignment,
            expectedSlots: checked.slots,
            signal,
          },
          async (expected, open) => {
            requireCurrent();
            const request = Object.freeze({
              authority,
              runtime,
              draftVersion,
              target,
              expected,
              phase,
              scope:
                target.documentSlot === expected.documentSlot
                  ? ("preview" as const)
                  : ("clearance" as const),
              signal: cancellation.renderSignal,
              deadline,
            });
            const reference = await waitForRetirement(
              authorizeRelease(request),
              workSignal,
            );
            requireCurrent();
            const receipt = recordData(reference, 11);
            const id = releaseId.safeParse(receipt.id);
            const observed = readReviewRenditionSlot(receipt.slot);
            const { expiresAt } = receipt;
            if (
              !id.success ||
              receipt.request !== request ||
              receipt.sessionId !== checked.session.sessionId ||
              receipt.assignmentId !== checked.session.assignmentId ||
              receipt.reviewCommitment !== checked.session.reviewCommitment ||
              receipt.journalHead !== checked.session.journalHead ||
              receipt.phase !== phase ||
              receipt.scope !== request.scope ||
              receipt.targetDocumentSlot !== target.documentSlot ||
              JSON.stringify(observed) !== JSON.stringify(expected) ||
              typeof expiresAt !== "number" ||
              !Number.isFinite(expiresAt) ||
              expiresAt > deadline ||
              !spendRelease(id.data, expiresAt)
            ) {
              throw new PreviewError("review_mismatch");
            }

            const requireRelease = () => {
              requireCurrent();
              if (performance.now() >= expiresAt) {
                throw new PreviewError("review_mismatch");
              }
            };
            const authorized = Object.freeze({
              id: id.data,
              request,
              slot: observed,
              expiresAt,
            });
            requireRelease();
            const incoming = await useResource(
              "release",
              request.signal,
              (job) => loadRelease(authorized, job),
            );
            requireRelease();
            const { frame, key } = recordData(incoming, 2);
            const opened = await open(observed, frame, key);
            requireRelease();
            if (request.scope === "preview") {
              releases.push(Object.freeze({ id: id.data, expiresAt }));
            }
            return opened;
          },
          {
            requireCurrent,
            reserve({ bytes, pages, documents, largestFrame }) {
              requireCurrent();
              if (
                bytes + 8 * largestFrame + PDF_FLATE_FIXED_WORKING_BYTES >
                  workingBytes ||
                pages > work.pixels
              ) {
                throw new ReviewRenditionError("processing_limit");
              }
              try {
                charge({
                  bytes,
                  pages,
                  objects: 2 * documents + 3 * pages,
                  streams: 2 * pages,
                  streamBytes: bytes,
                  operators: 7 * pages,
                });
              } catch {
                throw new ReviewRenditionError("processing_limit");
              }
              return work.pixels;
            },
            spendPixels(used) {
              work.pixels -= used;
            },
          },
        );
        requireCurrent();
        return await use(
          Object.freeze({
            normalized,
            review: checked.review,
            assignment: checked.assignment,
            draft: checked.draft,
            signal,
          }),
        );
      } finally {
        if (normalized) releaseStandardReviewRenditionSet(normalized, signal);
      }
    }

    function prepareClearance(binding: Binding, workingBytes: number) {
      const cost = clearanceCost(binding);
      if (cost.bytes > work.bytes || cost.bytes + cost.scratch > workingBytes) {
        throw new PreviewError("processing_limit");
      }
      work.bytes -= cost.bytes;
      chargeRender(cost.pages, cost.pixels);
      charge({
        bytes: 0,
        pages: 0,
        objects: 0,
        streams: cost.pages,
        streamBytes: cost.streamBytes,
        operators: 0,
      });
      return {
        cost,
        clearance: {
          budget: {
            remainingSetBytes: cost.bytes,
            remainingSetPages: cost.pages,
            remainingSetPixels: cost.pixels,
          },
          requireCurrent,
          render(...args: Parameters<RenderUnmarkedSigningPage>) {
            return useResource("clearance", args[1], (job) =>
              clearance(...args, runtime, job),
            );
          },
        },
      };
    }

    for (const slot of checked.selected) {
      const metadataBytes =
        4_096 + 512 * slot.pageCount + 256 * checked.review.plan.fields.length;
      const available = residual.remainingWorkingBytes - metadataBytes;
      let allocated: Usage | undefined;
      let sourceBytes = 0;
      const releases: DisplayRelease[] = [];
      const writing = withReopened(
        slot,
        "write",
        available,
        releases,
        async (source) => {
          const { cost, clearance } = prepareClearance(source, available);
          sourceBytes =
            cost.checked.normalized.documents[slot.documentSlot - 1].byteLength;
          const job = createStandardReopenedSigningMarkPreviewWriter(
            writer,
            source,
          );
          if (!job.success) return job;
          return await job.write({
            documentSlot: slot.documentSlot,
            clearance,
            requireCurrent,
            budget: {
              ...residual,
              remainingWorkingBytes: available - cost.bytes,
            },
            reserve(usage) {
              requireCurrent();
              // Leave the same parser budget available to T202 on its own pass.
              charge(usage);
              allocated = usage;
              return true;
            },
          });
        },
      );
      const written = await waitForRetirement(trackWork(writing), workSignal);
      if (!written.success) return written;
      requireCurrent();
      const usage = allocated;
      if (
        !usage ||
        written.pageCount !== slot.pageCount ||
        written.documentId !== slot.documentId ||
        written.documentVersionId !== slot.documentVersionId
      ) {
        return fail("review_mismatch");
      }

      await setImmediate();
      requireCurrent();
      const originalBytes = sourceBytes + usage.bytes;
      const reading = withReopened(
        slot,
        "readback",
        available - originalBytes,
        releases,
        async (independent) => {
          const { cost, clearance } = prepareClearance(
            independent,
            available - originalBytes,
          );
          const readbackBudget = {
            ...residual,
            remainingWorkingBytes: available - cost.bytes,
          };
          charge(usage);
          if (readbackBudget.remainingWorkingBytes < 0) {
            return fail("processing_limit");
          }
          const read = await checkSigningMarkPreview(written, independent, {
            budget: readbackBudget,
            clearance,
            requireCurrent,
          });
          if (!read.success) return read;
          requireCurrent();
          const document =
            cost.checked.normalized.documents[slot.documentSlot - 1];
          const pairPixels =
            2 *
            document.pages.reduce(
              (sum, page) => sum + page.pixelWidth * page.pixelHeight,
              0,
            );
          chargeRender(2 * slot.pageCount, pairPixels);
          const pixelWorkingBytes = available - cost.bytes - originalBytes;
          if (pixelWorkingBytes < 0) return fail("processing_limit");
          const measured = await checkSigningMarkPixels(read, {
            budget: {
              remainingSetPages: slot.pageCount,
              remainingSetPixels: pairPixels,
              remainingWorkingBytes: pixelWorkingBytes,
            },
            deadline,
            runtime,
            requireCurrent,
            render(request, signal) {
              return useResource("pixels", signal, (job) =>
                render(request, signal, job),
              );
            },
          });
          if (!measured.success) return measured;
          requireCurrent();
          const display = takeCheckedSigningMarkDisplay(measured, runtime);
          if (
            !display ||
            display.pdf.size !== usage.bytes ||
            display.facts.documentSlot !== slot.documentSlot ||
            display.facts.documentId !== slot.documentId ||
            display.facts.documentVersionId !== slot.documentVersionId ||
            display.facts.pages.length !== slot.pageCount
          ) {
            return fail("review_mismatch");
          }
          return { success: true as const, display };
        },
      );
      const accepted = await waitForRetirement(trackWork(reading), workSignal);
      if (!accepted.success) return accepted;
      requireCurrent();
      // Keep the staged Blob and both Node read copies charged until retirement.
      residual.remainingWorkingBytes = available - 3 * usage.bytes;
      if (residual.remainingWorkingBytes < 0) return fail("processing_limit");
      if (releases.length !== 2) return fail("review_mismatch");
      pending.push({
        ...accepted.display,
        slot,
        releases: Object.freeze(releases),
      });
      await setImmediate();
      requireCurrent();
    }

    staged.set(result, consumeSet);
    stagedComplete = true;
    return result;
  } catch (error) {
    return fail(
      isRevoked()
        ? "processing_unavailable"
        : error instanceof PreviewError
          ? error.code
          : error instanceof ReviewRenditionError ||
              error instanceof PdfNormalizedReopenError
            ? error.code === "verification_failed"
              ? "review_mismatch"
              : error.code
            : "processing_unavailable",
    );
  } finally {
    running = false;
    if (!stagedComplete) {
      revoke();
      releaseProcess();
    }
  }

  async function consumeSet(live: Live, consume: Consume) {
    staged.delete(result);
    const checked = bound;
    try {
      if (!checked || !matches(live) || !isCurrent()) {
        revoke();
        return false;
      }
    } catch {
      revoke();
      return false;
    }
    running = true;
    let accepting = true;
    const transfers: Promise<boolean>[] = [];
    try {
      const slots = Object.freeze(
        pending.map(({ facts }, index) => {
          let started = false;
          function transferPdf(transfer: Transfer) {
            if (started || !accepting || !isCurrent()) {
              return Promise.resolve(false);
            }
            started = true;
            const reading = trackWork(
              pending[index].pdf.arrayBuffer().then((buffer) => {
                const bytes = new Uint8Array(buffer);
                if (!isCurrent()) {
                  clearBytes(bytes);
                  return undefined;
                }
                buffers.add(bytes);
                return bytes;
              }),
            );
            const transferring = (async () => {
              let bytes: Uint8Array<ArrayBuffer> | undefined;
              try {
                bytes = await waitForRetirement(reading, workSignal);
                if (!bytes || !isCurrent()) return false;
                const owned = bytes;
                const source = Object.freeze({
                  byteLength: owned.byteLength,
                  byteAt(offset: number) {
                    return Number.isSafeInteger(offset) && isCurrent()
                      ? owned[offset]
                      : undefined;
                  },
                });
                await waitForRetirement(
                  Promise.resolve().then(() => {
                    requireCurrent();
                    return transfer(source, retirementSignal);
                  }),
                  workSignal,
                );
                return isCurrent();
              } catch (error) {
                if (isRevoked()) return false;
                throw error;
              } finally {
                if (bytes) {
                  buffers.delete(bytes);
                  clearBytes(bytes);
                }
              }
            })();
            void transferring.catch(revoke);
            transfers.push(transferring);
            return transferring;
          }
          return Object.freeze({ facts, transferPdf });
        }),
      );
      const display = registerCheckedDraftDisplay({
        authority,
        binding: Object.freeze({
          sessionId: checked.session.sessionId,
          assignmentId: checked.session.assignmentId,
          reviewRevisionId: checked.session.reviewRevisionId,
          reviewCommitment: checked.session.reviewCommitment,
          draftVersion,
        }),
        values: checked.draft.entries,
        deadline,
        retirementSignal,
        isCurrent,
        slots: pending.map(({ slot, facts, releases }) => ({
          documentSlot: slot.documentSlot,
          documentId: slot.documentId,
          documentVersionId: slot.documentVersionId,
          resourceId: slot.resourceId,
          ciphertextVersionId: slot.ciphertextVersionId,
          releases,
          pages: facts.pages.map(({ pageSha256, marks }) => ({
            pixelDigest: pageSha256,
            fieldIds: marks.map(({ fieldId }) => fieldId),
          })),
        })),
      });
      const lease = Object.freeze({
        slots,
        display,
        retirementSignal,
        isCurrent,
      });
      const scope = display.scope();
      if (!scope) return false;

      const submissionDeadline = Math.min(
        deadline,
        ...pending.flatMap(({ releases }) =>
          releases.map(({ expiresAt }) => expiresAt),
        ),
      );
      const submission = Object.freeze({
        authority,
        draftVersion,
        display,
        scope,
        isLiveAt(wallTime: number, timestamp: number) {
          return (
            !isRevoked() &&
            wallTime < expiresAt &&
            timestamp < submissionDeadline
          );
        },
      });
      submissionLeases.set(lease, () =>
        isCurrent() && submission.isLiveAt(Date.now(), performance.now())
          ? submission
          : undefined,
      );
      retirementSignal.addEventListener(
        "abort",
        () => submissionLeases.delete(lease),
        { once: true },
      );
      const consuming = Promise.resolve().then(() => {
        requireCurrent();
        return consume(lease);
      });
      await waitForRetirement(consuming, workSignal);
      accepting = false;
      const completed = await waitForRetirement(
        Promise.all(transfers),
        workSignal,
      );
      return completed.every(Boolean) && isCurrent();
    } catch {
      return false;
    } finally {
      accepting = false;
      revoke();
      running = false;
      releaseProcess();
    }
  }
}

/** Resolve only leases issued for a complete, still-current T238 preview. */
export function readPreviewSubmissionLease(lease: object) {
  return submissionLeases.get(lease)?.();
}

/** Consume a complete private display set once under the same live fence. */
export function readStagedStandardSigningPreviewSet(
  result: object,
  live: Live,
  consume: Consume,
) {
  return staged.get(result)?.(live, consume);
}
