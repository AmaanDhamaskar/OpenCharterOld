// SPDX-License-Identifier: AGPL-3.0-or-later

import { checkDocumentGrants } from "../document-grants.ts";
import { recordData } from "../sealed/browser-data.ts";
import {
  openSealedReviewRendition,
  readSealedReviewRendition,
} from "../sealed/review-rendition.ts";
import { isPdfJobAborted } from "./job-cancellation.ts";
import { matchReviewedPdfSet, pdfProcessingLimits } from "./limits.ts";
import { PdfNormalizedReopenError } from "./normalized-reopen.ts";
import { pdfGeometryPixelsPerSet } from "./page-geometry.ts";
import {
  createReviewRenditionJob,
  parseReviewRenditionBudget,
  readReviewRenditionSlot,
  requireActiveRendition,
  ReviewRenditionError,
  reviewRenditionFrameOverhead,
  reviewRenditionScopeSchema,
  type OpenReviewRendition,
} from "./review-rendition.ts";
import {
  openStandardReviewRendition,
  readStandardReviewRendition,
} from "./standard-review-rendition.ts";

type Slot = ReturnType<typeof readReviewRenditionSlot>;
type Opened = Awaited<ReturnType<OpenReviewRendition>>;
type CheckedReview = Parameters<typeof matchReviewedPdfSet>[1];
type Measurement = ReturnType<typeof snapshotMeasurement>;
type SetBinding = Readonly<{
  signal: AbortSignal;
  review: unknown;
  reviewState: string;
  slots: readonly Slot[];
  backgrounds: readonly Readonly<{
    pdf: Blob;
    images: readonly Blob[];
    drawings: readonly Blob[];
  }>[];
  reviewScope: Readonly<{
    companyId: string;
    envelopeId: string;
    reviewRevisionId: string;
  }>;
  normalized: Readonly<{
    mode: Slot["mode"];
    stage: "normalized";
    documents: readonly Measurement[];
  }>;
}>;
export type OpenSetInput = Readonly<{
  review: unknown;
  verifiedAssignment: unknown;
  expectedSlots: unknown;
  budget?: unknown;
  signal: AbortSignal;
}>;
type OpenSlot = (
  observed: unknown,
  frame: unknown,
  secret: unknown,
) => Promise<object>;
type ReopenWork = Readonly<{
  requireCurrent: () => void;
  reserve: (
    cost: Readonly<{
      bytes: number;
      pages: number;
      documents: number;
      largestFrame: number;
    }>,
  ) => number;
  spendPixels: (pixels: number) => void;
}>;
export type OpenReviewedSlot = (
  expected: Slot,
  openSlot: OpenSlot,
  signal: AbortSignal,
) => Promise<unknown>;

const setBudget = Object.freeze({
  remainingSetBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetPages: pdfProcessingLimits.pagesPerSet,
  remainingSetPixels: pdfGeometryPixelsPerSet,
});

function requireReview(review: unknown, state?: string): CheckedReview {
  const checked = checkDocumentGrants(review);
  if (
    !checked.success ||
    (state !== undefined && JSON.stringify(checked.review) !== state)
  ) {
    throw new ReviewRenditionError("verification_failed");
  }
  return checked.review;
}

function compareId(left: string, right: string): number {
  return left < right ? -1 : Number(left > right);
}

// T79 treats these three collections as keyed sets. Keep the plan's document
// and field slots and its explicit serial route in their original order.
function comparableReview({
  mode,
  plan,
  reviewedDocuments,
  grants,
}: CheckedReview): string {
  return JSON.stringify({
    mode,
    plan: {
      ...plan,
      recipients: [...plan.recipients].sort((a, b) => compareId(a.id, b.id)),
    },
    reviewedDocuments: [...reviewedDocuments].sort((a, b) =>
      compareId(a.documentId, b.documentId),
    ),
    grants: [...grants].sort(
      (a, b) =>
        compareId(a.recipientId, b.recipientId) ||
        compareId(a.documentId, b.documentId),
    ),
  });
}

function readSlots(input: unknown, count: number) {
  if (
    !Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Array.prototype ||
    Object.getOwnPropertyDescriptor(input, "length")?.value !== count ||
    Reflect.ownKeys(input).length !== count + 1
  ) {
    throw new ReviewRenditionError("verification_failed");
  }
  return Array.from({ length: count }, (_, index) => {
    const entry = Object.getOwnPropertyDescriptor(input, String(index));
    if (!entry?.enumerable || !Object.hasOwn(entry, "value")) {
      throw new ReviewRenditionError("verification_failed");
    }
    return readReviewRenditionSlot(entry.value);
  });
}

function snapshotMeasurement(slot: Slot, result: Opened) {
  const { documentId, documentVersionId } = slot;
  const { byteLength, pageCount } = result;
  const pages = result.pages.map(
    ({
      objectNumber,
      widthMillionths,
      heightMillionths,
      pixelWidth,
      pixelHeight,
    }) =>
      Object.freeze({
        objectNumber,
        widthMillionths,
        heightMillionths,
        pixelWidth,
        pixelHeight,
      }),
  );
  return Object.freeze({
    documentId,
    documentVersionId,
    byteLength,
    pageCount,
    pages: Object.freeze(pages),
  });
}

function checkSlots(
  slots: readonly Slot[],
  scope: ReturnType<typeof reviewRenditionScopeSchema.parse>,
) {
  const resourceIds = new Set<string>();
  const ciphertextVersionIds = new Set<string>();
  const first = slots[0];
  for (const [index, slot] of slots.entries()) {
    if (
      slot.documentSlot !== index + 1 ||
      slot.keyVersion !== first.keyVersion ||
      JSON.stringify(slot.sealedKeyParameters) !==
        JSON.stringify(first.sealedKeyParameters) ||
      slot.companyId !== scope.companyId ||
      slot.envelopeId !== scope.envelopeId ||
      slot.reviewRevisionId !== scope.reviewRevisionId ||
      slot.reviewRevisionNumber !== scope.reviewRevisionNumber ||
      slot.purpose !== scope.purpose ||
      slot.mode !== scope.mode ||
      resourceIds.has(slot.resourceId) ||
      ciphertextVersionIds.has(slot.ciphertextVersionId)
    ) {
      throw new ReviewRenditionError("verification_failed");
    }
    resourceIds.add(slot.resourceId);
    ciphertextVersionIds.add(slot.ciphertextVersionId);
  }
}

const reopenedSets = new WeakMap<object, SetBinding>();

/** Release the complete background set when its owning standard phase settles. */
export function releaseStandardReviewRenditionSet(
  handle: object,
  signal: AbortSignal,
) {
  const binding = reopenedSets.get(handle);
  return (
    binding?.normalized.mode === "standard" &&
    binding.signal === signal &&
    reopenedSets.delete(handle)
  );
}

/** Resolve a complete set only for the original, still-current checked review. */
export function readReopenedPdfSetForReview(
  input: unknown,
  review: unknown,
  mode: Slot["mode"],
) {
  const binding =
    input !== null && typeof input === "object"
      ? reopenedSets.get(input)
      : undefined;
  if (
    !binding ||
    binding.normalized.mode !== mode ||
    binding.review !== review ||
    isPdfJobAborted(binding.signal)
  ) {
    return undefined;
  }
  try {
    const current = requireReview(review, binding.reviewState);
    requireActiveRendition(binding.signal);
    return {
      normalized: binding.normalized,
      review: current,
      reviewScope: binding.reviewScope,
    };
  } catch {
    return undefined;
  }
}

/** Keep the authenticated PDF and its closed image spans in private custody. */
export function readReopenedPdfBackgroundsForReview(
  input: unknown,
  review: unknown,
  mode: Slot["mode"],
  signal: AbortSignal,
) {
  if (
    input === null ||
    typeof input !== "object" ||
    !readReopenedPdfSetForReview(input, review, mode)
  ) {
    return undefined;
  }
  const binding = reopenedSets.get(input);
  return binding && binding.signal === signal ? binding.backgrounds : undefined;
}

/** Match all authenticated slot commitments and grants to the verified review. */
export function matchesStandardReopenedSigningReview(
  input: unknown,
  review: unknown,
  signal: AbortSignal,
  verified: CheckedReview,
  slots: readonly Slot[],
) {
  if (input === null || typeof input !== "object") return false;
  const binding = reopenedSets.get(input);
  const checked = readReopenedPdfSetForReview(input, review, "standard");
  return (
    binding !== undefined &&
    binding.signal === signal &&
    checked !== undefined &&
    comparableReview(checked.review) === comparableReview(verified) &&
    JSON.stringify(binding.slots) === JSON.stringify(slots)
  );
}

/** Open in review order and register only after every exact slot succeeds. */
async function openSet(
  mode: Slot["mode"],
  {
    review,
    verifiedAssignment,
    expectedSlots,
    budget = setBudget,
    signal,
  }: OpenSetInput,
  openReviewedSlot: OpenReviewedSlot,
  work?: ReopenWork,
) {
  const [open, read] =
    mode === "sealed"
      ? [openSealedReviewRendition, readSealedReviewRendition]
      : [openStandardReviewRendition, readStandardReviewRendition];
  const job = createReviewRenditionJob(mode, signal, work?.requireCurrent);
  try {
    // The trusted caller projects both facts from the same verified T79
    // assignment. A structurally valid T16 review alone carries no scope.
    const { context, grantReview } = recordData(verifiedAssignment, 2);
    const scope = reviewRenditionScopeSchema.parse(recordData(context, 6));
    const checked = requireReview(review);
    const verified = requireReview(grantReview);
    if (comparableReview(checked) !== comparableReview(verified)) {
      throw new ReviewRenditionError("verification_failed");
    }
    const reviewState = JSON.stringify(checked);
    const slots = readSlots(expectedSlots, checked.plan.documents.length);
    if (scope.mode !== mode || scope.purpose !== checked.plan.purpose) {
      throw new ReviewRenditionError("verification_failed");
    }
    checkSlots(slots, scope);

    const limits = parseReviewRenditionBudget(budget);
    if (!limits.success) throw new ReviewRenditionError("processing_limit");
    const remaining = limits.data;
    const stage = "normalized" as const;
    const projected = matchReviewedPdfSet(
      {
        mode,
        stage,
        documents: slots.map((slot) => ({
          documentId: slot.documentId,
          documentVersionId: slot.documentVersionId,
          pageCount: slot.pageCount,
          byteLength: slot.frameByteLength - reviewRenditionFrameOverhead,
        })),
      },
      checked,
    );
    if (!projected.success) {
      throw new ReviewRenditionError(
        projected.code === "processing_limit"
          ? "processing_limit"
          : "verification_failed",
      );
    }
    if (
      projected.totalBytes > remaining.remainingSetBytes ||
      projected.totalPages > remaining.remainingSetPages ||
      projected.totalPages > remaining.remainingSetPixels
    ) {
      throw new ReviewRenditionError("processing_limit");
    }

    if (work) {
      const pixels = work.reserve({
        bytes: projected.totalBytes,
        pages: projected.totalPages,
        documents: slots.length,
        largestFrame: Math.max(
          ...slots.map(({ frameByteLength }) => frameByteLength),
        ),
      });
      remaining.remainingSetPixels = Math.min(
        remaining.remainingSetPixels,
        pixels,
      );
    }

    const documents = [];
    const backgrounds = [];
    for (const slot of slots) {
      requireReview(review, reviewState);
      requireActiveRendition(signal);
      work?.requireCurrent();
      if (slot.pageCount > remaining.remainingSetPixels) {
        throw new ReviewRenditionError("processing_limit");
      }
      const slotBudget = Object.freeze({ ...remaining });
      const receipt = Object.freeze({});
      const operation: { pending?: Promise<Opened> } = {};
      let available = true;
      const openSlot: OpenSlot = (observed, frame, secret) => {
        const opening = (async () => {
          if (!available) throw new ReviewRenditionError("verification_failed");
          available = false;
          requireReview(review, reviewState);
          work?.requireCurrent();
          operation.pending = open(
            job,
            { expected: slot, observed, frame, budget: slotBudget },
            secret,
          );
          await operation.pending;
          return receipt;
        })();
        // Observe immediately even when the callback ignores the promise.
        void opening.catch(() => {});
        return opening;
      };
      let result: unknown;
      let measured: Opened | undefined;
      try {
        result = await openReviewedSlot(slot, openSlot, signal);
      } finally {
        available = false;
        // Drain the one permitted open before advancing or reporting a failure.
        measured = await operation.pending?.catch(() => undefined);
        delete operation.pending;
      }
      requireReview(review, reviewState);
      requireActiveRendition(signal);
      work?.requireCurrent();
      const attested = read(job, measured);
      if (
        result !== receipt ||
        !measured ||
        !attested ||
        JSON.stringify(attested) !== JSON.stringify(slot)
      ) {
        throw new ReviewRenditionError("verification_failed");
      }

      remaining.remainingSetBytes -= measured.byteLength;
      remaining.remainingSetPages -= measured.pageCount;
      remaining.remainingSetPixels -= measured.pixels;
      work?.spendPixels(measured.pixels);
      documents.push(snapshotMeasurement(slot, measured));
      backgrounds.push(
        Object.freeze({
          pdf: Object.freeze(measured.pdf),
          images: Object.freeze(measured.pages.map(({ image }) => image.bytes)),
          drawings: Object.freeze(
            measured.pages.map(({ drawing }) => drawing.bytes),
          ),
        }),
      );
    }

    const { companyId, envelopeId, reviewRevisionId } = scope;
    const handle = Object.freeze({});
    reopenedSets.set(
      handle,
      Object.freeze({
        signal,
        review,
        reviewState,
        slots: Object.freeze(slots),
        backgrounds: Object.freeze(backgrounds),
        reviewScope: Object.freeze({
          companyId,
          envelopeId,
          reviewRevisionId,
        }),
        normalized: Object.freeze({
          mode,
          stage,
          documents: Object.freeze(documents),
        }),
      }),
    );
    return handle;
  } catch (error) {
    requireActiveRendition(signal);
    if (
      error instanceof ReviewRenditionError ||
      error instanceof PdfNormalizedReopenError
    ) {
      throw error;
    }
    throw new ReviewRenditionError("verification_failed");
  }
}

export function openSealedReviewRenditionSet(
  input: OpenSetInput,
  openReviewedSlot: OpenReviewedSlot,
) {
  return openSet("sealed", input, openReviewedSlot);
}

export function openStandardReviewRenditionSet(
  input: OpenSetInput,
  openReviewedSlot: OpenReviewedSlot,
  work?: ReopenWork,
) {
  return openSet("standard", input, openReviewedSlot, work);
}
