// SPDX-License-Identifier: AGPL-3.0-or-later

import { checkDocumentGrants } from "../document-grants.ts";
import { recordData } from "../sealed/browser-data.ts";
import {
  openSealedReviewRendition,
  readSealedReviewRendition,
} from "../sealed/review-rendition.ts";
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
  type ReadReviewRendition,
} from "./review-rendition.ts";

type Slot = ReturnType<typeof readReviewRenditionSlot>;
type Opened = Awaited<ReturnType<OpenReviewRendition>>;
type CheckedReview = Parameters<typeof matchReviewedPdfSet>[1];
type Measurement = ReturnType<typeof snapshotMeasurement>;
type SetBinding = Readonly<{
  signal: AbortSignal;
  review: unknown;
  reviewState: string;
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
  scope: unknown;
  expectedSlots: unknown;
  budget?: unknown;
  signal: AbortSignal;
}>;
type OpenSlot = (
  observed: unknown,
  frame: unknown,
  secret: unknown,
) => Promise<object>;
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

/**
 * Give each lane a private registry. Only its own consumers can read handles
 * from it, even if a different adapter produces an identically shaped result.
 */
export function createReviewRenditionSetAccess(
  mode: Slot["mode"],
  open: OpenReviewRendition,
  read: ReadReviewRendition,
) {
  const reopenedSets = new WeakMap<object, SetBinding>();

  /** Resolve a complete set only for the original, still-current checked review. */
  function readForReview(input: unknown, review: unknown) {
    const binding =
      input !== null && typeof input === "object"
        ? reopenedSets.get(input)
        : undefined;
    if (!binding || binding.review !== review || binding.signal.aborted) {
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

  /** Open in review order and register only after every exact slot succeeds. */
  async function openSet(
    {
      review,
      scope: expectedScope,
      expectedSlots,
      budget = setBudget,
      signal,
    }: OpenSetInput,
    openReviewedSlot: OpenReviewedSlot,
  ) {
    const job = createReviewRenditionJob(mode, signal);
    try {
      const checked = requireReview(review);
      const reviewState = JSON.stringify(checked);
      const scope = reviewRenditionScopeSchema.parse(
        recordData(expectedScope, 6),
      );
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

      const documents = [];
      for (const slot of slots) {
        requireReview(review, reviewState);
        requireActiveRendition(signal);
        if (slot.pageCount > remaining.remainingSetPixels) {
          throw new ReviewRenditionError("processing_limit");
        }
        const slotBudget = Object.freeze({ ...remaining });
        const receipt = Object.freeze({});
        const opened: { result?: Opened } = {};
        let available = true;
        const openSlot: OpenSlot = async (observed, frame, secret) => {
          if (!available) throw new ReviewRenditionError("verification_failed");
          available = false;
          requireReview(review, reviewState);
          opened.result = await open(
            job,
            { expected: slot, observed, frame, budget: slotBudget },
            secret,
          );
          return receipt;
        };
        let result: unknown;
        try {
          result = await openReviewedSlot(slot, openSlot, signal);
        } finally {
          available = false;
        }
        requireReview(review, reviewState);
        requireActiveRendition(signal);
        const measured = opened.result;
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
        documents.push(snapshotMeasurement(slot, measured));
      }

      const { companyId, envelopeId, reviewRevisionId } = scope;
      const handle = Object.freeze({});
      reopenedSets.set(
        handle,
        Object.freeze({
          signal,
          review,
          reviewState,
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

  return { openSet, readForReview };
}

export const {
  openSet: openSealedReviewRenditionSet,
  readForReview: readSealedReopenedPdfSetForReview,
} = createReviewRenditionSetAccess(
  "sealed",
  openSealedReviewRendition,
  readSealedReviewRendition,
);
