// SPDX-License-Identifier: AGPL-3.0-or-later

import { isDeepStrictEqual as same } from "node:util";
import { z } from "zod";
import { validateFieldSubmission } from "../field-submissions.ts";
import { transaction } from "../guest-redemption/contracts.ts";
import {
  committedNoticeAudit,
  hexDigest,
  lockedGuestSession,
  noticeReviewInputs,
  positive,
  reviewedDocuments,
  scopedJournal,
} from "../guest-verification/notice-contracts.ts";
import { readNoticeReview } from "../guest-verification/notice-review.ts";
import {
  readData,
  reviewInstantSchema,
} from "../review-commitment-projections.ts";
import { readVerifiedReviewProjection } from "../review-commitment.ts";
import { closed, flowId, id, time } from "./contracts.ts";

const committedConsent = closed({
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  reviewRevisionNumber: positive,
  mode: z.literal("standard"),
  purpose: z.literal("signing"),
  reviewCommitment: hexDigest,
  reviewExpiresAt: reviewInstantSchema,
  assignmentId: id,
  signerPrincipalId: id,
  contactVersionId: id,
  flowId,
  sessionId: id,
  verificationOperationId: id,
  disclosureOperationId: flowId,
  operationId: flowId,
  receiptId: flowId,
  accepted: z.literal(true),
  consentVersion: z.literal(1),
  assignedDocuments: reviewedDocuments,
  evidenceId: id,
  eventSequence: positive.min(2),
  eventDigest: hexDigest,
  occurredAt: z.iso.datetime({ precision: 3 }),
  deadline: time,
  servicePrincipalId: id,
  transaction,
});

export type CommittedDraftConsent = z.output<typeof committedConsent>;

const current = closed({
  locked: lockedGuestSession,
  checkedAt: reviewInstantSchema,
  workloadExpiresAt: time,
  inputs: noticeReviewInputs,
  disclosure: committedNoticeAudit,
  consent: committedConsent,
  checkedDraft: z.unknown(),
});

/** Inputs come from fresh, independently locked worker reads. */
export function readDraftContext(input: unknown, now: number) {
  const source = current.parse(input);
  const { locked, checkedAt, workloadExpiresAt, inputs, disclosure, consent } =
    source;
  const { slot, session, authorityExpiresAt, issuedAt } = locked.state;
  const { scope } = slot.source.challenge;
  const { companyId, envelopeId, reviewRevisionId, assignmentId } = scope;
  const timestamp = Date.parse(checkedAt);
  const deadline = Math.min(
    workloadExpiresAt,
    authorityExpiresAt,
    session.expiresAt,
    Date.parse(disclosure.expiresAt),
  );
  const consentTime = Date.parse(consent.occurredAt);
  const disclosedAt = Date.parse(disclosure.recordedAt);
  if (
    slot.anchor.family !== "signer" ||
    scope.purpose !== "sign" ||
    scope.attemptId !== null ||
    disclosure.mode !== "standard" ||
    disclosure.purpose !== "sign" ||
    disclosure.policies.consent !== 1 ||
    disclosure.verifiers.consent === null ||
    locked.checkedAt < issuedAt ||
    timestamp < locked.checkedAt ||
    timestamp > now ||
    now >= deadline ||
    disclosure.checkedAt > disclosure.recordedAt ||
    Date.parse(disclosure.checkedAt) < issuedAt ||
    disclosedAt >=
      Math.min(
        disclosure.workloadExpiresAt,
        disclosure.responseExpiresAt,
        disclosure.authorityExpiresAt,
        disclosure.sessionExpiresAt,
      ) ||
    disclosedAt > consentTime ||
    consentTime > timestamp ||
    consentTime >= Math.min(consent.deadline, session.expiresAt) ||
    consent.deadline > disclosure.authorityExpiresAt ||
    consent.deadline > session.expiresAt ||
    disclosure.sessionExpiresAt !== session.expiresAt ||
    new Set([slot.operationId, disclosure.operationId, consent.operationId])
      .size !== 3 ||
    consent.receiptId === consent.evidenceId
  ) {
    return undefined;
  }

  const expected = {
    companyId,
    envelopeId,
    reviewRevisionId,
    assignmentId,
    flowId: slot.anchor.flowId,
    sessionId: session.id,
  };
  if (
    Object.entries(expected).some(
      ([key, value]) =>
        readData(consent, key) !== value || readData(disclosure, key) !== value,
    ) ||
    consent.reviewRevisionNumber !== disclosure.reviewRevisionNumber ||
    consent.reviewCommitment !== disclosure.commitment ||
    consent.reviewExpiresAt !== disclosure.expiresAt ||
    consent.verificationOperationId !== slot.operationId ||
    consent.disclosureOperationId !== disclosure.operationId ||
    consent.servicePrincipalId !== disclosure.servicePrincipalId ||
    consent.transaction.loginRole !== disclosure.transaction.loginRole ||
    consent.transaction.xid === disclosure.transaction.xid
  ) {
    return undefined;
  }

  const { count, head } = scopedJournal.parse(inputs.checkpoint);
  const checked = readNoticeReview(inputs, locked, checkedAt, {
    ...scope,
    purpose: "sign",
    attemptId: null,
    mode: disclosure.mode,
    reviewRevisionNumber: disclosure.reviewRevisionNumber,
    commitment: disclosure.commitment,
    policies: disclosure.policies,
    expiresAt: disclosure.expiresAt,
    documents: consent.assignedDocuments,
    journal: { count, head },
  });
  const pending = checked?.pendingConsents.find(
    (entry) => entry.assignmentId === assignmentId,
  );
  const review = readVerifiedReviewProjection(
    inputs.review,
    inputs.storedReview,
  );
  if (
    !checked ||
    !review.success ||
    !pending ||
    pending.evidenceId !== consent.evidenceId ||
    pending.sequence !== consent.eventSequence ||
    pending.occurredAt !== consent.occurredAt ||
    disclosure.journal.count >= pending.sequence ||
    !Array.isArray(inputs.events)
  ) {
    return undefined;
  }
  // T231 has checked these exact own-data rows against the independent head.
  const consentRow = readData(inputs.events, String(pending.sequence - 1));
  const disclosureRow = readData(
    inputs.events,
    String(disclosure.journal.count - 1),
  );
  if (
    !consentRow ||
    typeof consentRow !== "object" ||
    readData(consentRow, "digest") !== consent.eventDigest ||
    !disclosureRow ||
    typeof disclosureRow !== "object" ||
    readData(disclosureRow, "digest") !== disclosure.journal.head
  ) {
    return undefined;
  }
  const { assignment } = review.projection;
  const signer = assignment.assignments.find(
    (row) => row.assignmentId === assignmentId,
  );
  if (
    signer?.role !== "signer" ||
    signer.principalId !== consent.signerPrincipalId ||
    signer.contactVersionId !== consent.contactVersionId
  ) {
    return undefined;
  }

  const documents = consent.assignedDocuments.map(({ documentId }) => {
    const document = assignment.documents.find(
      (document) => document.documentId === documentId,
    );
    if (!document) throw new Error("Guest draft unavailable.");
    return document;
  });
  const ordinals = new Map(
    documents.map(({ documentId }, index) => [documentId, index + 1]),
  );
  const plan = assignment.grantReview.plan;
  const fields = plan.fields.filter(
    (field) => field.recipientId === assignmentId,
  );

  const fieldPlan = Object.freeze(
    fields.map(({ kind, documentId, page, rect }) => {
      const document = ordinals.get(documentId);
      if (!document) throw new Error("Guest draft unavailable.");
      const { x, y, width, height } = rect;
      return Object.freeze([
        document,
        page,
        kind,
        x,
        y,
        width,
        height,
      ] as const);
    }),
  );

  function readValues(values: readonly (string | boolean)[]) {
    if (values.length !== fields.length) return undefined;
    const signerScope = { companyId, envelopeId, reviewRevisionId };
    const signer = { ...signerScope, recipientId: assignmentId };
    const submission = validateFieldSubmission(
      { ...signerScope, plan },
      signer,
      {
        ...signer,
        entries: fields.map(({ id: fieldId, kind }, index) => ({
          fieldId,
          kind,
          value: values[index],
        })),
      },
    );
    if (submission.success) return submission.draft;
  }

  return {
    locked,
    checkedAt: timestamp,
    workloadExpiresAt,
    checkedDraft: source.checkedDraft,
    withCheckedDraft: (checkedDraft: unknown) => ({ ...source, checkedDraft }),
    deadline,
    consent,
    disclosure,
    documents,
    fieldPlan,
    readValues,
    reviewInput: inputs.review,
    previewSnapshot: {
      reviewInput: inputs.review,
      storedReview: inputs.storedReview,
      checkpoint: inputs.checkpoint,
      rows: inputs.events,
      history: inputs.history,
    },
    journal: { count, head },
    events: inputs.events,
    binding: [
      consent,
      disclosure.operationId,
      disclosure.verifiers.binding,
      disclosure.journal,
      disclosure.policies,
      disclosure.recordedAt,
    ],
  };
}

export type DraftContext = NonNullable<ReturnType<typeof readDraftContext>>;
export function sameDraftValues(
  left: ReturnType<DraftContext["readValues"]>,
  right: ReturnType<DraftContext["readValues"]>,
) {
  return left !== undefined && right !== undefined && same(left, right);
}
