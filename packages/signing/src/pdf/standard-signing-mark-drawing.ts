// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { TextDecoder, types } from "node:util";
import { companyKeyBytes } from "../byte-views.ts";
import { openEnvelopePayload } from "../envelope-payloads.ts";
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
import { snapshotPdfBytes } from "./bytes.ts";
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
  envelopeKey: Uint8Array;
}>;
type VerifiedAssignment = NonNullable<
  ReturnType<typeof readReviewAssignmentProjection>
>;
type Draft = Extract<
  ReturnType<typeof validateFieldSubmission>,
  { success: true }
>["draft"];
type DraftInput = Readonly<{
  recipientId: string;
  evidenceId: string;
  draft: unknown;
  fields: object;
}>;

export type StandardSigningSlot = Readonly<{
  documentSlot: number;
  documentId: string;
  documentVersionId: string;
}>;

export type FrozenStandardSigningReview = Readonly<{
  companyId: string;
  envelopeId: string;
  reviewRevisionId: string;
  reviewCommitment: string;
  history: unknown;
  slots: readonly StandardSigningSlot[];
}>;

const bindingKeys = [
  "normalized",
  "review",
  "signal",
  "reviewInput",
  "storedReview",
  "history",
  "submissions",
  "envelopeKey",
] as const;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const approvals = new WeakMap<object, string>();

function failure(
  code:
    | "review_mismatch"
    | "invalid_review"
    | "invalid_history"
    | "invalid_submission"
    | "processing_unavailable"
    | "processing_limit"
    | "standard_signatures_required",
) {
  return Object.freeze({ success: false as const, code });
}

export function isFrozenStandardSigningHistory(frozen: unknown) {
  try {
    if (
      !isRecord(frozen) ||
      !Object.isFrozen(frozen) ||
      Reflect.ownKeys(frozen).length !== 2
    ) {
      return false;
    }
    const journalCount = readData(frozen, "journalCount");
    const facts = readData(frozen, "signatures");
    if (
      !Number.isSafeInteger(journalCount) ||
      types.isProxy(facts) ||
      !Array.isArray(facts) ||
      Object.getPrototypeOf(facts) !== Array.prototype ||
      !Object.isFrozen(facts) ||
      facts.length > envelopePlanLimits.recipients ||
      Reflect.ownKeys(facts).length !== facts.length + 1
    ) {
      return false;
    }
    for (let index = 0; index < facts.length; index++) {
      const fact = readData(facts, String(index));
      if (
        !isRecord(fact) ||
        !Object.isFrozen(fact) ||
        Reflect.ownKeys(fact).length !== 2
      ) {
        return false;
      }
      for (const kind of ["consent", "signature"]) {
        const receipt = readData(fact, kind);
        if (!isRecord(receipt) || !Object.isFrozen(receipt)) return false;
        const keys = Reflect.ownKeys(receipt);
        // Both T116 receipt kinds contain fewer than twenty scalar fields.
        if (
          keys.length > 20 ||
          keys.some((key) => {
            if (typeof key !== "string") return true;
            const value = readData(receipt, key);
            return typeof value !== "string" && typeof value !== "number";
          })
        ) {
          return false;
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function matchesFrozenHistory(history: object, frozen: unknown) {
  if (
    !isRecord(frozen) ||
    readData(history, "journalCount") !== readData(frozen, "journalCount")
  ) {
    return false;
  }
  const facts = readData(history, "signatures") as readonly object[];
  const expected = readData(frozen, "signatures");
  return (
    Array.isArray(expected) &&
    facts.length === expected.length &&
    facts.every((fact, index) => {
      const pinned = readData(expected, String(index)) as object;
      return ["consent", "signature"].every((kind) => {
        const actual = readData(fact, kind) as object;
        const receipt = readData(pinned, kind) as object;
        const keys = Object.keys(actual);
        return (
          Reflect.ownKeys(receipt).length === keys.length &&
          keys.every((key) => readData(actual, key) === readData(receipt, key))
        );
      });
    })
  );
}

function matchesFrozenReview(
  assignment: VerifiedAssignment,
  history: object,
  frozen: FrozenStandardSigningReview,
) {
  const { companyId, envelopeId, reviewRevisionId } = assignment.context;
  const signatures = readData(history, "signatures") as readonly object[];
  const first = signatures[0];
  const signature = first && readData(first, "signature");
  return (
    companyId === frozen.companyId &&
    envelopeId === frozen.envelopeId &&
    reviewRevisionId === frozen.reviewRevisionId &&
    isRecord(signature) &&
    readData(signature, "reviewCommitment") === frozen.reviewCommitment &&
    assignment.documents.length === frozen.slots.length &&
    assignment.documents.every(
      ({ documentSlot, documentId, documentVersionId }, index) => {
        const slot = frozen.slots[index];
        return (
          documentSlot === slot.documentSlot &&
          documentId === slot.documentId &&
          documentVersionId === slot.documentVersionId
        );
      },
    ) &&
    matchesFrozenHistory(history, frozen.history)
  );
}

export function renditionSlots(
  reviewInput: object,
  assignment: VerifiedAssignment,
) {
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

function immutableDraft(draft: unknown, fieldCount: number) {
  if (!isRecord(draft) || !Object.isFrozen(draft)) return false;
  const entries = readData(draft, "entries");
  if (
    types.isProxy(entries) ||
    !Array.isArray(entries) ||
    Object.getPrototypeOf(entries) !== Array.prototype ||
    entries.length !== fieldCount ||
    !Object.isFrozen(entries)
  ) {
    return false;
  }
  for (let index = 0; index < entries.length; index++) {
    const entry = readData(entries, String(index));
    if (!isRecord(entry) || !Object.isFrozen(entry)) return false;
  }
  return true;
}

/** Open one committed T245 record under its independently verified receipt. */
export function readAuthenticatedStandardDraft(
  fields: object,
  key: Uint8Array,
  keyVersion: number,
  evidenceId: string,
  review: Parameters<typeof validateFieldSubmission>[0],
  signer: Parameters<typeof validateFieldSubmission>[1],
) {
  const { companyId, envelopeId, reviewRevisionId } = signer;
  let plaintext: Buffer | undefined;
  try {
    plaintext = openEnvelopePayload(
      key,
      {
        mode: "standard",
        companyId,
        envelopeId,
        reviewRevisionId,
        resourceId: evidenceId,
        purpose: "entered-fields",
        keyVersion,
      },
      fields,
    );
    const authenticated = validateFieldSubmission(
      review,
      signer,
      JSON.parse(utf8.decode(plaintext)),
    );
    return authenticated.success ? authenticated.draft : undefined;
  } catch {
    return undefined;
  } finally {
    plaintext?.fill(0);
  }
}

function readDraftInputs(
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
    submissions.length > envelopePlanLimits.recipients ||
    !Object.isFrozen(submissions) ||
    Reflect.ownKeys(submissions).length !== facts.length + 1
  ) {
    return undefined;
  }
  const expected = new Map(
    facts.map((fact) => {
      const signature = readData(fact, "signature") as object;
      return [readData(signature, "receiptId"), signature];
    }),
  );
  const { fields: reviewedFields } = assignment.grantReview.plan;
  const fieldCounts = new Map<string, number>();
  for (const { recipientId } of reviewedFields) {
    fieldCounts.set(recipientId, (fieldCounts.get(recipientId) ?? 0) + 1);
  }

  // Allow for key and cipher state, both receipts per signer, and parsed
  // field records. Scale the remaining scratch with the encoded payloads
  // to cover the decoded buffers, JSON, retained values and approval hash.
  let bytes = 4_096 + 4_096 * facts.length + 256 * reviewedFields.length;
  const rows: DraftInput[] = [];
  for (let index = 0; index < facts.length; index++) {
    const row = readData(submissions, String(index));
    if (
      !isRecord(row) ||
      !Object.isFrozen(row) ||
      Reflect.ownKeys(row).length !== 3
    ) {
      return undefined;
    }
    const signature = readData(row, "signature");
    if (!isRecord(signature) || !Object.isFrozen(signature)) return undefined;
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
    const recipientId = readData(committed, "assignmentId") as string;
    const fieldCount = fieldCounts.get(recipientId);
    const draft = readData(row, "draft");
    if (fieldCount === undefined || !immutableDraft(draft, fieldCount)) {
      return undefined;
    }
    const fields = readData(row, "fields");
    if (!isRecord(fields) || !Object.isFrozen(fields)) return undefined;
    const ciphertext = readData(fields, "ciphertext");
    if (typeof ciphertext !== "string") return undefined;
    bytes += 32 * ciphertext.length;
    rows.push({
      recipientId,
      evidenceId: readData(committed, "evidenceId") as string,
      draft,
      fields,
    });
    expected.delete(receiptId);
  }
  return { bytes, rows };
}

function readDrafts(
  rows: readonly DraftInput[],
  assignment: VerifiedAssignment,
  key: Uint8Array,
  keyVersion: number,
) {
  const { companyId, envelopeId, reviewRevisionId } = assignment.context;
  const scope = { companyId, envelopeId, reviewRevisionId };
  const review = { ...scope, plan: assignment.grantReview.plan };
  const drafts: Draft[] = [];
  for (const { recipientId, evidenceId, draft, fields } of rows) {
    const signer = { ...scope, recipientId };
    const checked = validateFieldSubmission(review, signer, draft);
    if (!checked.success) return undefined;
    const authenticated = readAuthenticatedStandardDraft(
      fields,
      key,
      keyVersion,
      evidenceId,
      review,
      signer,
    );
    // T17 validated both sets against the same assignment and review order.
    if (
      !authenticated ||
      authenticated.entries.some(
        ({ value }, index) => value !== checked.draft.entries[index].value,
      )
    ) {
      return undefined;
    }
    drafts.push(authenticated);
  }
  return Object.freeze(drafts);
}

// T116 and T17 validated these values in the same synchronous job. Hash
// only canonical scalar data and keep the binding inside the private job.
function hashApproval(history: object, drafts: readonly Draft[]) {
  const facts = readData(history, "signatures") as readonly object[];
  const receipts = facts.map((fact) =>
    ["consent", "signature"].map((type) => {
      const receipt = readData(fact, type) as object;
      return Object.keys(receipt)
        .sort()
        .map((key) => [key, readData(receipt, key)]);
    }),
  );
  const values = drafts
    .map(({ recipientId, entries }) => ({
      recipientId,
      fields: entries.map(({ fieldId, kind, value }) => [fieldId, kind, value]),
    }))
    .sort((left, right) => left.recipientId.localeCompare(right.recipientId));
  const count = readData(history, "journalCount");
  return createHash("sha256")
    .update(JSON.stringify([count, receipts, values]))
    .digest("hex");
}

export function readStandardSigningMarkApproval(job: object) {
  return approvals.get(job);
}

/** Prepare one private complete standard drawing from independently authenticated facts. */
export function createStandardSigningMarkDrawingJob(
  input: Input,
  reserveApprovalWorkingBytes?: (bytes: number) => boolean,
  frozen?: FrozenStandardSigningReview,
) {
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
    if (
      !assignment ||
      (frozen && !matchesFrozenReview(assignment, history, frozen))
    ) {
      return failure("review_mismatch");
    }
    const slots = renditionSlots(reviewInput, assignment);
    const keyVersion = slots[0]?.keyVersion;
    if (typeof keyVersion !== "number") return failure("review_mismatch");
    // Check every supplied draft's size before T17 copies it, the envelope
    // key is copied or any submission is opened.
    const draftInputs = readDraftInputs(
      binding.submissions,
      history,
      assignment,
    );
    if (!draftInputs) return failure("invalid_submission");
    const { bytes, rows } = draftInputs;
    if (reserveApprovalWorkingBytes && !reserveApprovalWorkingBytes(bytes)) {
      return failure("processing_limit");
    }

    const key = snapshotPdfBytes(
      binding.envelopeKey,
      companyKeyBytes,
      companyKeyBytes,
    );
    if (!key) return failure("invalid_submission");
    let drafts: readonly Draft[] | undefined;
    try {
      drafts = readDrafts(rows, assignment, key, keyVersion);
    } finally {
      key.fill(0);
    }
    if (!drafts) return failure("invalid_submission");

    const { signal } = owner;
    if (
      !matchesStandardReopenedSigningReview(
        normalized,
        review,
        signal,
        assignment.grantReview,
        slots,
      )
    ) {
      return failure("review_mismatch");
    }
    const approval = hashApproval(history, drafts);
    const drawing = bindStandardSigningMarkSetDrawing(
      Object.freeze({ normalized, review, signal }),
      drafts,
    );
    if (drawing.success) approvals.set(drawing, approval);
    return drawing;
  } catch {
    return failure("processing_unavailable");
  }
}
