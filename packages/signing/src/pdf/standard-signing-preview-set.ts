// SPDX-License-Identifier: AGPL-3.0-or-later

import { setImmediate } from "node:timers/promises";
import { z } from "zod";
import { isRecord, readData } from "../review-commitment-projections.ts";
import { recordData } from "../sealed/browser-data.ts";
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
import { PDF_FLATE_FIXED_WORKING_BYTES } from "./streams.ts";

type Bound = NonNullable<
  ReturnType<typeof readStandardSigningPreviewAuthority>
>;
type Slot = Bound["slots"][number];
type PixelOptions = Parameters<typeof checkSigningMarkPixels>[1];
type Display = NonNullable<ReturnType<typeof takeCheckedSigningMarkDisplay>>;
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
    // The adapter independently authenticates one committed, one-use release.
    release: (request: ReleaseRequest) => Promise<unknown>;
    clearance: (
      ...args: [...Parameters<RenderUnmarkedSigningPage>, runtime: object]
    ) => Promise<unknown>;
    render: PixelOptions["render"];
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
    retirementSignal: AbortSignal;
    isCurrent: () => boolean;
  }>,
) => void | Promise<void>;

const maximumProcessBytes = 384 * 1024 * 1024;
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
  reserved: z.int().min(0).max(maximumProcessBytes),
});
const releaseId = z
  .string()
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const staged = new WeakMap<
  object,
  (live: Live, consume: Consume) => Promise<boolean>
>();
let active: object | undefined;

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
    release,
    clearance,
    render,
  } = options;
  if (active || !runtime || typeof runtime !== "object") {
    return fail("processing_unavailable");
  }
  const owner = readPdfDrawingCancellation(options.owner);
  if (!owner) return fail("processing_unavailable");

  const result = Object.freeze({ success: true as const });
  const pending: Display[] = [];
  const buffers = new Set<Uint8Array<ArrayBuffer>>();
  const releases = new Set<string>();
  const children: ReturnType<typeof createPdfDrawingCancellation>[] = [];
  let running = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let bound: Bound | undefined;

  function releaseProcess() {
    if (!running && active === result) active = undefined;
  }

  const { revoke, retirementSignal } = owner;
  function cleanup() {
    staged.delete(result);
    clearTimeout(timer);
    bound?.retirement.removeEventListener("abort", revoke);
    bound = undefined;
    releases.clear();
    pending.length = 0;
    for (const bytes of buffers) clearBytes(bytes);
    buffers.clear();
    for (const child of children) child.revoke();
    children.length = 0;
    releaseProcess();
  }

  if (!owner.claim(cleanup)) return fail("processing_unavailable");
  active = result;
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

  function isCurrent() {
    if (owner?.isRevoked()) return false;
    try {
      if (
        performance.now() < deadline &&
        Date.now() < expiresAt &&
        matches(current()) &&
        !owner?.isRevoked() &&
        performance.now() < deadline &&
        Date.now() < expiresAt
      ) {
        return true;
      }
    } catch {
      // The trusted service could no longer assert the exact live authority.
    }
    revoke();
    return false;
  }

  function requireCurrent() {
    if (!isCurrent()) throw new PreviewError("processing_unavailable");
  }

  let stagedComplete = false;
  try {
    if (!matches(current()) || owner.isRevoked()) {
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
      maximumProcessBytes - work.reserved,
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
      use: (binding: Binding) => Promise<T>,
    ) {
      requireCurrent();
      const child = createPdfDrawingCancellation();
      children.push(child);
      const cancellation = readPdfDrawingCancellation(child.signal);
      if (!cancellation) throw new PreviewError("processing_unavailable");
      cancellation.retirementSignal.addEventListener("abort", revoke, {
        once: true,
      });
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
            const incoming = await release(request);
            requireCurrent();
            const { reference, frame, key } = recordData(incoming, 3);
            const receipt = recordData(reference, 9);
            const id = releaseId.safeParse(receipt.id);
            const observed = readReviewRenditionSlot(receipt.slot);
            if (
              !id.success ||
              releases.has(id.data) ||
              receipt.request !== request ||
              receipt.sessionId !== checked.session.sessionId ||
              receipt.assignmentId !== checked.session.assignmentId ||
              receipt.reviewCommitment !== checked.session.reviewCommitment ||
              receipt.journalHead !== checked.session.journalHead ||
              receipt.scope !== request.scope ||
              receipt.targetDocumentSlot !== target.documentSlot ||
              JSON.stringify(observed) !== JSON.stringify(expected)
            ) {
              throw new PreviewError("review_mismatch");
            }
            releases.add(id.data);
            const opened = await open(observed, frame, key);
            requireCurrent();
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
          async render(...args: Parameters<RenderUnmarkedSigningPage>) {
            requireCurrent();
            const observation = await clearance(...args, runtime);
            // T150 clears any transferred surface even on retirement.
            isCurrent();
            return observation;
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
      const written = await withReopened(
        slot,
        "write",
        available,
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
      const accepted = await withReopened(
        slot,
        "readback",
        available - originalBytes,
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
            async render(request, signal) {
              requireCurrent();
              const observation = await render(request, signal);
              // T203 owns and clears the transferred pair even after abort.
              isCurrent();
              return observation;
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
      if (!accepted.success) return accepted;
      requireCurrent();
      // Keep the staged Blob and both Node read copies charged until retirement.
      residual.remainingWorkingBytes = available - 3 * usage.bytes;
      if (residual.remainingWorkingBytes < 0) return fail("processing_limit");
      pending.push(accepted.display);
      await setImmediate();
      requireCurrent();
    }

    staged.set(result, consumeSet);
    stagedComplete = true;
    return result;
  } catch (error) {
    return fail(
      owner.isRevoked()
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
    try {
      if (!matches(live) || !isCurrent()) {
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
          async function transferPdf(transfer: Transfer) {
            if (started || !accepting || !isCurrent()) return false;
            started = true;
            const transferring = (async () => {
              const bytes = new Uint8Array(
                await pending[index].pdf.arrayBuffer(),
              );
              try {
                if (!isCurrent()) return false;
                buffers.add(bytes);
                const source = Object.freeze({
                  byteLength: bytes.byteLength,
                  byteAt(offset: number) {
                    return Number.isSafeInteger(offset) && isCurrent()
                      ? bytes[offset]
                      : undefined;
                  },
                });
                await transfer(source, retirementSignal);
                return isCurrent();
              } finally {
                buffers.delete(bytes);
                clearBytes(bytes);
              }
            })();
            void transferring.catch(revoke);
            transfers.push(transferring);
            return await transferring;
          }
          return Object.freeze({ facts, transferPdf });
        }),
      );
      await consume(Object.freeze({ slots, retirementSignal, isCurrent }));
      accepting = false;
      const completed = await Promise.all(transfers);
      return completed.every(Boolean) && isCurrent();
    } catch {
      return false;
    } finally {
      accepting = false;
      revoke();
      await Promise.allSettled(transfers);
      running = false;
      releaseProcess();
    }
  }
}

/** Consume a complete private display set once under the same live fence. */
export function readStagedStandardSigningPreviewSet(
  result: object,
  live: Live,
  consume: Consume,
) {
  return staged.get(result)?.(live, consume);
}
