// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { validateFieldSubmission } from "../field-submissions.ts";
import { verifyRecipientJournalProgress } from "../recipient-journal-progress.ts";
import { isRecord } from "../review-commitment-projections.ts";
import { readVerifiedReviewProjection } from "../review-commitment.ts";
import { recordData } from "../sealed/browser-data.ts";
import { renditionSlots } from "./standard-signing-mark-drawing.ts";

const id = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const authoritySchema = z.strictObject({
  role: z.literal("signer"),
  sessionId: id,
  assignmentId: id,
  principalId: id,
  contactVersionId: id,
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  reviewCommitment: digest,
  journalHead: digest,
  journalCount: z.int().min(0).max(2_147_483_647),
  deadline: z.number(),
});
export type PreviewAuthority = Readonly<z.output<typeof authoritySchema>>;
export type PreviewSnapshot = Readonly<{
  reviewInput: unknown;
  storedReview: unknown;
  checkpoint: unknown;
  rows: unknown;
  history: unknown;
}>;
type ReviewInput = Pick<PreviewSnapshot, "reviewInput" | "storedReview">;
type Draft = Extract<
  ReturnType<typeof validateFieldSubmission>,
  { success: true }
>["draft"];

const drafts = new WeakMap<
  object,
  Readonly<{
    authority: PreviewAuthority;
    draft: Draft;
    retirement: AbortSignal;
  }>
>();

/** Create a fresh draft identity on every edit, including an invalid edit. */
export function createStandardSigningPreviewDraft(
  authority: PreviewAuthority,
  snapshot: ReviewInput,
) {
  const authenticated = readPreviewReview(authority, snapshot);
  if (!authenticated) return undefined;
  const { session, review, assignment, expiresAt } = authenticated;
  const { companyId, envelopeId, reviewRevisionId } = session;
  const reviewed = {
    companyId,
    envelopeId,
    reviewRevisionId,
    plan: review.plan,
  };
  let version: AbortController | undefined;

  function retire() {
    const previous = version;
    version = undefined;
    previous?.abort();
  }

  function replace(submission: unknown) {
    const next = new AbortController();
    const previous = version;
    version = next;
    previous?.abort();
    if (performance.now() >= session.deadline || Date.now() >= expiresAt) {
      retire();
      return undefined;
    }
    const checked = validateFieldSubmission(reviewed, assignment, submission);
    if (!checked.success || next !== version) return undefined;
    const token = Object.freeze({});
    drafts.set(
      token,
      Object.freeze({
        authority,
        draft: checked.draft,
        retirement: next.signal,
      }),
    );
    next.signal.addEventListener("abort", () => drafts.delete(token), {
      once: true,
    });
    return token;
  }

  return Object.freeze({ replace, retire });
}

function freezeReview(value: object) {
  for (const child of Object.values(value) as unknown[]) {
    if (child !== null && typeof child === "object") freezeReview(child);
  }
  Object.freeze(value);
}

function readPreviewReview(
  authority: PreviewAuthority,
  { reviewInput, storedReview }: ReviewInput,
) {
  if (!isRecord(authority) || !Object.isFrozen(authority)) return undefined;
  const session = authoritySchema.safeParse(recordData(authority, 12));
  if (!session.success) return undefined;

  const verified = readVerifiedReviewProjection(reviewInput, storedReview);
  if (!verified.success) return undefined;
  const { assignment: checked, commitment, expiresAt } = verified.projection;
  const { context, grantReview, assignments } = checked;
  const {
    companyId,
    envelopeId,
    reviewRevisionId,
    assignmentId,
    principalId,
    contactVersionId,
    reviewCommitment,
  } = session.data;
  const signer = assignments.find((row) => row.assignmentId === assignmentId);
  if (
    context.purpose !== "signing" ||
    context.mode !== "standard" ||
    context.companyId !== companyId ||
    context.envelopeId !== envelopeId ||
    context.reviewRevisionId !== reviewRevisionId ||
    commitment.toString("hex") !== reviewCommitment ||
    signer?.role !== "signer" ||
    signer.principalId !== principalId ||
    signer.contactVersionId !== contactVersionId
  ) {
    return undefined;
  }

  freezeReview(grantReview);
  return {
    checked,
    consentVersion: verified.projection.consentVersion,
    session: Object.freeze(session.data),
    expiresAt: Date.parse(expiresAt),
    review: grantReview,
    assignment: Object.freeze({
      companyId,
      envelopeId,
      reviewRevisionId,
      recipientId: assignmentId,
    }),
  };
}

export function readStandardSigningPreviewAuthority(
  authority: PreviewAuthority,
  version: object,
  { reviewInput, storedReview, checkpoint, rows, history }: PreviewSnapshot,
) {
  const registered = drafts.get(version);
  if (
    !registered ||
    registered.authority !== authority ||
    registered.retirement.aborted ||
    !isRecord(reviewInput)
  ) {
    return undefined;
  }
  const authenticated = readPreviewReview(authority, {
    reviewInput,
    storedReview,
  });
  if (!authenticated) return undefined;
  const { checked, review, assignment, session } = authenticated;
  const { context, documents } = checked;
  const {
    companyId,
    envelopeId,
    reviewRevisionId,
    assignmentId,
    journalHead,
    journalCount,
  } = session;
  const progress = verifyRecipientJournalProgress(
    reviewInput,
    storedReview,
    checkpoint,
    rows,
    history,
  );
  if (
    !progress.success ||
    progress.checkpoint.head !== journalHead ||
    progress.checkpoint.count !== journalCount ||
    progress.stage.stage !== "individual-signing" ||
    !progress.stage.eligibleAssignmentIds.includes(assignmentId)
  ) {
    return undefined;
  }

  const submission = validateFieldSubmission(
    { companyId, envelopeId, reviewRevisionId, plan: review.plan },
    assignment,
    registered.draft,
  );
  if (!submission.success) return undefined;

  const grantedDocuments = new Set(
    review.grants
      .filter(({ recipientId }) => recipientId === assignmentId)
      .map(({ documentId }) => documentId),
  );
  const slots = Object.freeze(renditionSlots(reviewInput, checked));
  const selected = slots.filter(({ documentId }) =>
    grantedDocuments.has(documentId),
  );
  if (
    selected.length === 0 ||
    slots.length !== documents.length ||
    selected.length !== grantedDocuments.size ||
    registered.retirement.aborted
  ) {
    return undefined;
  }
  return {
    session,
    progress,
    consentVersion: authenticated.consentVersion,
    expiresAt: authenticated.expiresAt,
    review,
    verifiedAssignment: Object.freeze({ context, grantReview: review }),
    assignment,
    draft: submission.draft,
    retirement: registered.retirement,
    slots,
    selected,
  };
}
