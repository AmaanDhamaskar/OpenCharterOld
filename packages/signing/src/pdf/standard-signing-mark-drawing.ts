// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { types } from "node:util";
import { envelopePlanLimits } from "../envelope-plan.ts";
import { validateFieldSubmission } from "../field-submissions.ts";
import { deriveRecipientStage } from "../recipient-stage.ts";
import { readReviewAssignmentProjection } from "../review-assignment-commitment.ts";
import {
  isRecord,
  projectionSchema,
  readData,
  snapshot,
} from "../review-commitment-projections.ts";
import { readPdfDrawingCancellation } from "./job-cancellation.ts";
import { matchesStandardReopenedSigningReview } from "./review-rendition-set.ts";
import { readReviewRenditionSlot } from "./review-rendition.ts";
import { bindStandardSigningMarkSetDrawing } from "./signing-mark-drawing.ts";

type Input = Readonly<{
  normalized: unknown;
  review: unknown;
  signal: AbortSignal;
  reviewInput: unknown;
  storedReview: unknown;
  history: unknown;
  submissions: unknown;
}>;
type VerifiedAssignment = NonNullable<
  ReturnType<typeof readReviewAssignmentProjection>
>;
type Draft = Extract<
  ReturnType<typeof validateFieldSubmission>,
  { success: true }
>["draft"];

const bindingKeys = [
  "normalized",
  "review",
  "signal",
  "reviewInput",
  "storedReview",
  "history",
  "submissions",
] as const;

function failure(
  code:
    | "review_mismatch"
    | "invalid_review"
    | "invalid_history"
    | "invalid_submission"
    | "processing_unavailable"
    | "standard_signatures_required",
) {
  return Object.freeze({ success: false as const, code });
}

function renditionSlots(reviewInput: object, assignment: VerifiedAssignment) {
  const artifacts = projectionSchema.shape.artifacts.parse(
    snapshot(readData(reviewInput, "artifacts")),
  );
  const pages = new Map(
    assignment.documents.map(({ documentSlot, pageCount }) => [
      documentSlot,
      pageCount,
    ]),
  );
  return artifacts
    .filter(({ artifactPurpose }) => artifactPurpose === "normalized-pdf")
    .sort((left, right) => left.documentSlot - right.documentSlot)
    .map(({ frame, frameSha256, ...artifact }) =>
      readReviewRenditionSlot({
        ...artifact,
        pageCount: pages.get(artifact.documentSlot),
        frameByteLength: frame.byteLength,
        frameSha256: Buffer.from(frameSha256).toString("hex"),
        sealedKeyParameters: null,
      }),
    );
}

function immutableDraft(draft: unknown) {
  if (!isRecord(draft) || !Object.isFrozen(draft)) return false;
  const entries = readData(draft, "entries");
  if (
    types.isProxy(entries) ||
    !Array.isArray(entries) ||
    !Object.isFrozen(entries) ||
    entries.length > envelopePlanLimits.fields
  ) {
    return false;
  }
  for (let index = 0; index < entries.length; index++) {
    const entry = readData(entries, String(index));
    if (!isRecord(entry) || !Object.isFrozen(entry)) return false;
  }
  return true;
}

function readDrafts(
  submissions: unknown,
  history: object,
  assignment: VerifiedAssignment,
) {
  // T116 already validated the own-data history in this synchronous call.
  // The authenticated submissions arrive independently and may be reordered.
  const facts = readData(history, "signatures") as readonly object[];
  if (
    types.isProxy(submissions) ||
    !Array.isArray(submissions) ||
    Object.getPrototypeOf(submissions) !== Array.prototype ||
    submissions.length !== facts.length ||
    Reflect.ownKeys(submissions).length !== facts.length + 1 ||
    !Object.isFrozen(submissions)
  ) {
    return undefined;
  }
  const expected = new Map(
    facts.map((fact) => {
      const signature = readData(fact, "signature") as object;
      return [readData(signature, "receiptId"), signature];
    }),
  );
  const { companyId, envelopeId, reviewRevisionId } = assignment.context;
  const scope = { companyId, envelopeId, reviewRevisionId };
  const review = { ...scope, plan: assignment.grantReview.plan };
  const drafts: Draft[] = [];
  for (let index = 0; index < facts.length; index++) {
    const row = readData(submissions, String(index));
    if (
      !isRecord(row) ||
      !Object.isFrozen(row) ||
      Reflect.ownKeys(row).length !== 2
    ) {
      return undefined;
    }
    const signature = readData(row, "signature");
    const draft = readData(row, "draft");
    if (
      !isRecord(signature) ||
      !Object.isFrozen(signature) ||
      !immutableDraft(draft)
    ) {
      return undefined;
    }
    const receiptId = readData(signature, "receiptId");
    const committed = expected.get(receiptId);
    if (!committed) return undefined;
    const keys = Object.keys(committed);
    if (
      Reflect.ownKeys(signature).length !== keys.length ||
      keys.some((key) => readData(committed, key) !== readData(signature, key))
    ) {
      return undefined;
    }
    const checked = validateFieldSubmission(
      review,
      { ...scope, recipientId: readData(committed, "assignmentId") as string },
      draft,
    );
    if (!checked.success) return undefined;
    drafts.push(checked.draft);
    expected.delete(receiptId);
  }
  return expected.size === 0 ? Object.freeze(drafts) : undefined;
}

/** Prepare one private complete standard drawing from independently authenticated facts. */
export function createStandardSigningMarkDrawingJob(input: Input) {
  try {
    if (
      !isRecord(input) ||
      !Object.isFrozen(input) ||
      Reflect.ownKeys(input).length !== bindingKeys.length
    ) {
      return failure("review_mismatch");
    }
    const binding = Object.fromEntries(
      bindingKeys.map((key) => [key, readData(input, key)]),
    ) as Record<(typeof bindingKeys)[number], unknown>;
    const { normalized, review, reviewInput, storedReview, history } = binding;
    const owner = readPdfDrawingCancellation(binding.signal);
    if (!owner || !isRecord(reviewInput) || !isRecord(history)) {
      return failure("review_mismatch");
    }
    if (owner.isRevoked()) return failure("processing_unavailable");

    const stage = deriveRecipientStage(reviewInput, storedReview, history);
    if (!stage.success) return failure(stage.code);
    if (stage.stage !== "standard-signatures-committed") {
      return failure("standard_signatures_required");
    }

    const assignment = readReviewAssignmentProjection(
      readData(reviewInput, "assignment"),
    );
    if (!assignment) return failure("review_mismatch");
    const drafts = readDrafts(binding.submissions, history, assignment);
    if (!drafts) return failure("invalid_submission");

    const { signal } = owner;
    if (
      !matchesStandardReopenedSigningReview(
        normalized,
        review,
        signal,
        assignment.grantReview,
        renditionSlots(reviewInput, assignment),
      )
    ) {
      return failure("review_mismatch");
    }
    return bindStandardSigningMarkSetDrawing(
      Object.freeze({ normalized, review, signal }),
      drafts,
    );
  } catch {
    return failure("processing_unavailable");
  }
}
