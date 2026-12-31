// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import type { Artifact, Projection } from "../review-commitment-projections.ts";
import { boundedBytes, recordData } from "../sealed/browser-data.ts";
import { sealedKeyParametersSchema } from "../sealed/payloads.ts";
import { isPdfJobAborted } from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  PdfNormalizedReopenError,
  reopenNormalizedPdf,
} from "./normalized-reopen.ts";
import { pdfGeometryPixelsPerSet } from "./page-geometry.ts";

// T69 and T70 both add a marker, version, nonce and tag to the PDF length.
export const reviewRenditionFrameOverhead = 33;
const id = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const scopeFields = {
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  reviewRevisionNumber: z.int().min(1).max(2_147_483_647),
  purpose: z.enum(["signing", "secure-send"]),
};
export const reviewRenditionScopeSchema = z.strictObject({
  ...scopeFields,
  mode: z.enum(["standard", "sealed"]),
});
const slotFields = {
  ...scopeFields,
  artifactPurpose: z.literal("normalized-pdf"),
  documentId: id,
  documentVersionId: id,
  documentSlot: z.int().min(1).max(pdfProcessingLimits.documents),
  resourceId: id,
  ciphertextVersionId: id,
  sealedUploadId: z.null(),
  frameByteLength: z.int().min(reviewRenditionFrameOverhead + 1),
  frameSha256: z
    .string()
    .length(64)
    .regex(/^[0-9a-f]{64}$/),
  pageCount: z.int().min(1).max(pdfProcessingLimits.pagesPerDocument),
};

type StoredSlotProjection = Omit<Artifact, "frame" | "frameSha256"> & {
  frameSha256: string;
  frameByteLength: number;
  pageCount: number;
  sealedKeyParameters: Projection["review"]["sealedKeyParameters"];
};

const standardSlot = z.strictObject({
  ...slotFields,
  mode: z.literal("standard"),
  keyVersion: z.int().positive(),
  sealedKeyParameters: z.null(),
});
const sealedSlot = z.strictObject({
  ...slotFields,
  mode: z.literal("sealed"),
  purpose: z.literal("signing"),
  keyVersion: z.null(),
  sealedKeyParameters: sealedKeyParametersSchema.readonly(),
});
const slotSchema = z
  .discriminatedUnion("mode", [standardSlot, sealedSlot])
  .readonly() satisfies z.ZodType<StoredSlotProjection>;
const slotFieldCount = Object.keys(standardSlot.shape).length;
const budgetSchema = z.strictObject({
  remainingSetBytes: z.int().min(0).max(pdfProcessingLimits.bytesPerSet),
  remainingSetPages: z.int().min(0).max(pdfProcessingLimits.pagesPerSet),
  remainingSetPixels: z.int().min(0).max(pdfGeometryPixelsPerSet),
});

type Mode = Artifact["mode"];
type Slot<M extends Mode> = Extract<z.output<typeof slotSchema>, { mode: M }>;
type Opened = Awaited<ReturnType<typeof reopenNormalizedPdf>>;
type Job = Readonly<{
  mode: Mode;
  signal: AbortSignal;
  requireCurrent?: () => void;
}>;
type Input = Readonly<{
  expected: unknown;
  observed: unknown;
  frame: unknown;
  budget: unknown;
}>;

export type OpenReviewRendition = (
  job: Job,
  input: Input,
  secret: unknown,
) => Promise<Opened>;

export type ReadReviewRendition = (
  job: Job,
  result: unknown,
) => Slot<Mode> | undefined;

export class ReviewRenditionError extends Error {
  readonly code: PdfNormalizedReopenError["code"];

  constructor(code: ReviewRenditionError["code"]) {
    super(code);
    this.name = "ReviewRenditionError";
    this.code = code;
  }
}
const jobs = new WeakSet<Job>();

export function parseReviewRenditionBudget(input: unknown) {
  return budgetSchema.safeParse(recordData(input, 3));
}

export function requireActiveRendition(signal: AbortSignal) {
  if (isPdfJobAborted(signal)) {
    throw new ReviewRenditionError("processing_unavailable");
  }
}

/** Keep one cancellation signal and identity for sequential opens in this job. */
export function createReviewRenditionJob(
  mode: Mode,
  signal: AbortSignal,
  requireCurrent?: () => void,
): Job {
  if (
    (mode !== "standard" && mode !== "sealed") ||
    !(signal instanceof AbortSignal)
  ) {
    throw new ReviewRenditionError("verification_failed");
  }
  requireActiveRendition(signal);
  const job = Object.freeze({ mode, signal, requireCurrent });
  jobs.add(job);
  return job;
}

export function readReviewRenditionSlot(input: unknown) {
  const fields = recordData(input, slotFieldCount);
  if (fields.sealedKeyParameters !== null) {
    fields.sealedKeyParameters = recordData(fields.sealedKeyParameters, 3);
  }
  return slotSchema.parse(fields);
}

/** Each private lane owns its attestation registry and fixed authenticated opener. */
export function createReviewRenditionOpener<M extends Mode>(
  mode: M,
  openFrame: (
    frame: Uint8Array<ArrayBuffer>,
    slot: Slot<M>,
    secret: unknown,
    remainingSetBytes: number,
    signal: AbortSignal,
    requireCurrent?: () => void,
  ) => Uint8Array | Promise<Uint8Array>,
) {
  const bindings = new WeakMap<Opened, { job: Job; slot: Slot<M> }>();

  async function open(
    job: Job,
    input: Input,
    secret: unknown,
  ): Promise<Opened> {
    let signal: AbortSignal | undefined;
    try {
      if (!jobs.has(job) || job.mode !== mode) {
        throw new ReviewRenditionError("verification_failed");
      }
      signal = job.signal;
      requireActiveRendition(signal);
      job.requireCurrent?.();

      const fields = recordData(input, 4);
      const expected = readReviewRenditionSlot(fields.expected);
      const observed = readReviewRenditionSlot(fields.observed);
      if (
        fields.expected === fields.observed ||
        expected.mode !== mode ||
        JSON.stringify(expected) !== JSON.stringify(observed)
      ) {
        throw new ReviewRenditionError("verification_failed");
      }
      const budget = parseReviewRenditionBudget(fields.budget);
      const pdfLength = expected.frameByteLength - reviewRenditionFrameOverhead;
      const artifactLimit =
        mode === "sealed"
          ? pdfProcessingLimits.sealedBytesPerArtifact
          : pdfProcessingLimits.standardBytesPerArtifact;
      if (
        !budget.success ||
        pdfLength > artifactLimit ||
        pdfLength > budget.data.remainingSetBytes ||
        expected.pageCount > budget.data.remainingSetPages
      ) {
        throw new ReviewRenditionError("processing_limit");
      }
      const frame = boundedBytes(
        fields.frame,
        expected.frameByteLength,
        expected.frameByteLength,
      );
      const slot = expected as Slot<M>;

      // Both lane decoders snapshot the exact frame before any asynchronous work.
      const plaintext = await openFrame(
        frame,
        slot,
        secret,
        budget.data.remainingSetBytes,
        signal,
        job.requireCurrent,
      );
      let pending: Promise<Opened>;
      try {
        requireActiveRendition(signal);
        job.requireCurrent?.();
        if (plaintext.byteLength !== pdfLength) {
          throw new ReviewRenditionError("verification_failed");
        }
        // T130 snapshots its input synchronously. Discard the opener's copy now.
        pending = reopenNormalizedPdf(plaintext, {
          ...budget.data,
          mode,
          signal,
          ...(job.requireCurrent && {
            expectedPageCount: slot.pageCount,
            requireCurrent: job.requireCurrent,
          }),
        });
      } finally {
        plaintext.fill(0);
      }
      const result = await pending;
      requireActiveRendition(signal);
      job.requireCurrent?.();
      if (
        result.byteLength !== pdfLength ||
        result.pageCount !== slot.pageCount
      ) {
        throw new ReviewRenditionError("verification_failed");
      }
      bindings.set(result, { job, slot });
      return result;
    } catch (error) {
      if (signal) {
        requireActiveRendition(signal);
      }
      if (
        error instanceof ReviewRenditionError ||
        error instanceof PdfNormalizedReopenError
      ) {
        throw error;
      }
      throw new ReviewRenditionError("verification_failed");
    }
  }

  function read(job: Job, result: unknown): Slot<M> | undefined {
    const binding =
      typeof result === "object" && result !== null
        ? bindings.get(result as Opened)
        : undefined;
    return binding && binding.job === job && !isPdfJobAborted(job.signal)
      ? binding.slot
      : undefined;
  }

  return { open, read };
}
