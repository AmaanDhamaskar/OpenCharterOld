// SPDX-License-Identifier: AGPL-3.0-or-later

import { isDeepStrictEqual as same } from "node:util";
import { readReviewAssignmentProjection } from "../review-assignment-commitment.ts";
import { isRecord, readData } from "../review-commitment-projections.ts";
import {
  consentAuthorization,
  type ConsentVerdict,
  type PreparedConsent,
} from "./consent-contracts.ts";
import { readNoticeReview } from "./notice-review.ts";

type ConsentAuthorization = {
  verdict: ConsentVerdict;
  current: unknown;
  disclosure: ReturnType<typeof consentAuthorization.parse>["disclosure"];
};

export function readConsentAuthorization(
  input: unknown,
  prepared: PreparedConsent,
): ConsentAuthorization | undefined {
  const { review, disclosure } = consentAuthorization.parse(input);
  const { access, journal, locked, proofCheck, receipt, selection } = prepared;
  const { companyId, envelopeId, count, head } = journal;
  const checked = readNoticeReview(review, locked, access.checkedAt, {
    ...prepared.review,
    journal: { count, head },
  });
  if (!checked || checked.stage !== "individual-signing") return undefined;

  const { current, reviewed, pendingConsents } = checked;
  const { assignmentId, reviewRevisionId } = access.scope;
  const { slot, session, authorityExpiresAt } = locked.state;
  const expectedSelection = {
    command: selection.command,
    version: selection.version,
    accepted: selection.accepted,
    documents: reviewed.documents,
  };
  if (
    companyId !== reviewed.companyId ||
    envelopeId !== reviewed.envelopeId ||
    !same(access, current.access) ||
    reviewed.policies.consent !== selection.version ||
    !same(selection, expectedSelection) ||
    pendingConsents.some((pending) => pending.assignmentId === assignmentId) ||
    !isRecord(current.review)
  ) {
    return undefined;
  }

  const assignment = readReviewAssignmentProjection(
    readData(current.review, "assignment"),
  )?.assignments.find((row) => row.assignmentId === assignmentId);
  if (!assignment || assignment.role !== "signer") return undefined;

  const signer = {
    assignmentId,
    signerPrincipalId: assignment.principalId,
    contactVersionId: assignment.contactVersionId,
    verificationOperationId: slot.operationId,
  };
  // T233 supplies the proof receipt. Match it to the independently read T224
  // audit and to the authenticated prefix, which can have grown since T224.
  const disclosureEntry = Array.isArray(review.events)
    ? readData(review.events, String(disclosure.journal.count - 1))
    : undefined;
  const recordedAt = Date.parse(disclosure.recordedAt);
  if (
    !same(prepared.signer, signer) ||
    !same(receipt, {
      operationId: disclosure.operationId,
      verifiers: disclosure.verifiers,
    }) ||
    receipt.operationId === proofCheck.operationId ||
    receipt.operationId === slot.operationId ||
    disclosure.transaction.xid === proofCheck.xid ||
    disclosure.transaction.loginRole !== proofCheck.loginRole ||
    disclosure.servicePrincipalId !== proofCheck.principal ||
    disclosure.companyId !== companyId ||
    disclosure.envelopeId !== envelopeId ||
    disclosure.reviewRevisionId !== reviewRevisionId ||
    disclosure.reviewRevisionNumber !== reviewed.reviewRevisionNumber ||
    disclosure.assignmentId !== assignmentId ||
    disclosure.purpose !== "sign" ||
    disclosure.mode !== reviewed.mode ||
    disclosure.commitment !== reviewed.commitment ||
    disclosure.expiresAt !== access.expiresAt ||
    !same(disclosure.policies, reviewed.policies) ||
    disclosure.flowId !== slot.anchor.flowId ||
    disclosure.sessionId !== session.id ||
    disclosure.authorityExpiresAt !== authorityExpiresAt ||
    disclosure.sessionExpiresAt !== session.expiresAt ||
    disclosure.checkedAt > disclosure.recordedAt ||
    disclosure.recordedAt > access.checkedAt ||
    recordedAt >=
      Math.min(
        disclosure.responseExpiresAt,
        disclosure.workloadExpiresAt,
        authorityExpiresAt,
        session.expiresAt,
      ) ||
    !isRecord(disclosureEntry) ||
    readData(disclosureEntry, "digest") !== disclosure.journal.head
  ) {
    return undefined;
  }

  return {
    current,
    disclosure,
    verdict: {
      ...proofCheck,
      verified: true,
      review: reviewed,
      journal,
      signer,
      disclosureOperationId: disclosure.operationId,
      stageResult: checked.stage,
      eligible: true,
      selection: expectedSelection,
    },
  };
}
