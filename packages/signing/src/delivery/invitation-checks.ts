// SPDX-License-Identifier: AGPL-3.0-or-later

import type {
  ClaimCommand,
  ClaimReceipt,
  Eligibility,
  InvitationOperation,
  IssuanceCommand,
  IssuanceReceipt,
} from "./invitation-contracts.ts";
import { deny } from "./invitation-window.ts";

export const leaseUs = 5_000_000;
export const dispatchUs = 30_000_000;
export const invitationUs = 86_400_000_000;

/** Compare validated projections with schema-defined property order. */
export function same(first: object, second: object) {
  return JSON.stringify(first) === JSON.stringify(second);
}

export function checkEligibility(
  operation: InvitationOperation,
  eligibility: Eligibility,
  keyVersion: number,
) {
  const { intent, decision, liveAssignment, mailbox } = eligibility;
  const reviewed = {
    companyId: intent.companyId,
    envelopeId: intent.envelopeId,
    reviewRevisionId: intent.reviewRevisionId,
    reviewRevisionNumber: intent.reviewRevisionNumber,
    mode: intent.mode,
  };
  if (
    !same(operation, eligibility.operation) ||
    operation.companyId !== intent.companyId ||
    operation.operationId !== intent.operationId ||
    intent.operationId === intent.decisionOperationId ||
    decision.operationId !== intent.decisionOperationId ||
    decision.companyId !== reviewed.companyId ||
    decision.envelopeId !== reviewed.envelopeId ||
    decision.reviewRevisionId !== reviewed.reviewRevisionId ||
    decision.reviewRevisionNumber !== reviewed.reviewRevisionNumber ||
    decision.mode !== reviewed.mode ||
    !same(liveAssignment, {
      ...reviewed,
      assignmentId: intent.assignmentId,
      recipientPrincipalId: intent.recipientPrincipalId,
      deliveryVersionId: intent.deliveryVersionId,
      role: intent.role,
      purpose: intent.purpose,
    }) ||
    decision.membershipId !== intent.authorizingMembershipId ||
    decision.action !== intent.authorizingAction ||
    decision.purpose !== intent.purpose ||
    decision.reviewCommitment !== eligibility.recomputedReviewCommitment ||
    mailbox.deliveryVersionId !== intent.deliveryVersionId ||
    (intent.consentRevisionId !== null && mailbox.directorBinding === null) ||
    eligibility.keyVersion !== keyVersion ||
    eligibility.checkedAtUs >= eligibility.eligibleUntilUs ||
    eligibility.checkedAtUs >= eligibility.credentialUntilUs
  ) {
    deny();
  }

  if (intent.purpose === "sign") {
    if (intent.role !== "signer" || decision.action !== "approve_send") deny();
  } else if (
    intent.role !== "viewer" ||
    intent.mode !== "standard" ||
    decision.action !== "approve_share"
  ) {
    deny();
  }
}

export function checkClaim(
  receipt: ClaimReceipt,
  command: ClaimCommand,
  eligibility: Eligibility,
  nowUs: number,
) {
  const leaseExpiresAtUs = Math.min(
    receipt.claimedAtUs + leaseUs,
    eligibility.eligibleUntilUs,
  );

  if (
    !same(receipt, {
      ...command,
      claimedAtUs: receipt.claimedAtUs,
      leaseExpiresAtUs: receipt.leaseExpiresAtUs,
    }) ||
    receipt.claimedAtUs < eligibility.checkedAtUs ||
    receipt.claimedAtUs > nowUs ||
    receipt.leaseExpiresAtUs <= nowUs ||
    receipt.leaseExpiresAtUs !== leaseExpiresAtUs
  ) {
    deny();
  }
}

export function checkIssuance(
  receipt: IssuanceReceipt,
  command: IssuanceCommand,
  claim: ClaimReceipt,
  eligibility: Eligibility,
  ownerId: string,
  nowUs: number,
) {
  const { credential, closure, custody, audit } = receipt;
  const scope = {
    companyId: command.companyId,
    operationId: command.operationId,
  };
  const closureScope = {
    ...scope,
    claimCommandId: command.claimCommandId,
    workerInstanceId: command.workerInstanceId,
    fence: command.fence,
    closureCommandId: command.closureCommandId,
    issuanceId: credential.issuanceId,
  };

  const latestDispatchUs = Math.min(
    claim.leaseExpiresAtUs,
    closure.issuedAtUs + dispatchUs,
    credential.expiresAtUs,
    eligibility.eligibleUntilUs,
  );
  const latestExpiryUs = Math.min(
    closure.issuedAtUs + invitationUs,
    eligibility.credentialUntilUs,
  );

  if (
    !same(credential, {
      ...scope,
      closureCommandId: command.closureCommandId,
      issuanceId: credential.issuanceId,
      envelopeId: command.envelopeId,
      reviewRevisionId: command.reviewRevisionId,
      assignmentId: command.assignmentId,
      purpose: command.purpose,
      mode: command.mode,
      role: command.role,
      keyVersion: command.keyVersion,
      expiresAtUs: command.expiresAtUs,
      verifierMatched: true,
    }) ||
    !same(closure, {
      ...closureScope,
      outcome: "issued",
      issuedAtUs: closure.issuedAtUs,
      dispatchDeadlineUs: command.dispatchDeadlineUs,
    }) ||
    !same(custody, {
      ...closureScope,
      ownerId,
      leaseExpiresAtUs: claim.leaseExpiresAtUs,
      dispatchDeadlineUs: command.dispatchDeadlineUs,
    }) ||
    !same(audit, {
      ...closureScope,
      auditId: audit.auditId,
      ownerId,
      decisionOperationId: eligibility.decision.operationId,
    }) ||
    closure.issuedAtUs < Math.max(claim.claimedAtUs, eligibility.checkedAtUs) ||
    closure.issuedAtUs > nowUs ||
    closure.dispatchDeadlineUs <= nowUs ||
    closure.dispatchDeadlineUs > latestDispatchUs ||
    credential.expiresAtUs > latestExpiryUs
  ) {
    deny();
  }
}
