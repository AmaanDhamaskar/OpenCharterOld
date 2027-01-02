// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { same } from "./invitation-checks.ts";
import {
  committedMarker,
  currentCodeParent,
  lockedEligibility,
  mailBinding,
  mailChannel,
  markerRead,
  type CodeOrigin,
  type InitialDeliveryAdapters,
  type LiveEligibility,
  type MailBinding,
  type Marker,
} from "./initial-delivery-contracts.ts";
import type {
  DeliveryCustody,
  OriginalDelivery,
} from "./initial-delivery-custody.ts";
import {
  invitationTime,
  type SubscribeInvitationCancellation,
} from "./invitation-contracts.ts";

export function denyDelivery(): never {
  throw new Error("Initial delivery unavailable.");
}

function toMilliseconds(microseconds: number) {
  return Math.floor(microseconds / 1_000);
}

export function bindOriginal(
  original: OriginalDelivery,
  authenticated: unknown,
  codeOrigin?: CodeOrigin,
) {
  const channel = mailChannel.parse(authenticated);
  const { audience, invocationId, recipientVersionId } = channel;
  const dispatchId = randomUUID();
  const { kind } = original;
  if (kind === "invitation") {
    const source = original.binding;
    if (recipientVersionId !== source.deliveryVersionId) denyDelivery();
    return freezeBinding({
      kind,
      scope: {
        companyId: source.companyId,
        envelopeId: source.envelopeId,
        reviewRevisionId: source.reviewRevisionId,
        assignmentId: source.assignmentId,
        purpose: source.purpose,
        attemptId: null,
      },
      operationId: source.operationId,
      issuanceCommandId: source.closureCommandId,
      issuanceId: source.issuanceId,
      claimId: source.claimCommandId,
      assignedFlowId: null,
      dispatchId,
      workerId: source.workerInstanceId,
      audience,
      servicePrincipalId: source.workloadPrincipalId,
      custodyOwnerId: source.ownerId,
      invocationId,
      credentialId: source.issuanceId,
      claimFence: source.fence,
      generation: 1,
      recipientVersionId,
    });
  }
  if (
    !codeOrigin ||
    recipientVersionId !== codeOrigin.parent.recipientVersionId
  ) {
    denyDelivery();
  }
  const { identity } = original.target;
  return freezeBinding({
    kind,
    scope: {
      companyId: identity.companyId,
      envelopeId: identity.envelopeId,
      reviewRevisionId: identity.reviewRevisionId,
      assignmentId: identity.assignmentId,
      purpose: identity.purpose,
      attemptId: null,
    },
    operationId: identity.operationId,
    issuanceCommandId: identity.issuanceCommandId,
    issuanceId: identity.invitationId,
    claimId: identity.operationId,
    assignedFlowId: identity.flowId,
    dispatchId,
    workerId: identity.workerInstanceId,
    audience,
    servicePrincipalId: identity.servicePrincipalId,
    custodyOwnerId: identity.custodyOwnerId,
    invocationId,
    credentialId: identity.challengeId,
    claimFence: 1,
    generation: 1,
    recipientVersionId: codeOrigin.parent.recipientVersionId,
  });
}

function freezeBinding(input: MailBinding) {
  const binding = mailBinding.parse(input);
  Object.freeze(binding.scope);
  return Object.freeze(binding);
}

function matchIssuance(
  original: OriginalDelivery,
  current: LiveEligibility,
  codeOrigin?: CodeOrigin,
) {
  const { issuance, issuanceTransaction, custodyExpiresAt, sendBy } = current;
  if (original.kind === "code") {
    const { target, issuedAt, challengeExpiresAt } = original;
    return (
      same(issuanceTransaction, target.transaction) &&
      issuance.keyVersion === target.identity.invitationKeyVersion &&
      issuance.issuedAt === issuedAt &&
      issuance.expiresAt === challengeExpiresAt &&
      issuance.leaseEndsAt === target.custodyExpiresAt &&
      custodyExpiresAt === target.custodyExpiresAt &&
      !!codeOrigin &&
      same(currentCodeParent.parse(current.eligibility), codeOrigin.parent)
    );
  }

  const { binding, eligibility, issuedAtUs } = original;
  const { decision, mailbox, intent } = eligibility;
  return (
    same(issuanceTransaction, original.issuanceTransaction) &&
    issuance.keyVersion === eligibility.keyVersion &&
    issuance.issuedAt === toMilliseconds(issuedAtUs) &&
    issuance.expiresAt === toMilliseconds(binding.expiresAtUs) &&
    issuance.leaseEndsAt === toMilliseconds(binding.leaseExpiresAtUs) &&
    custodyExpiresAt === toMilliseconds(binding.dispatchDeadlineUs) &&
    sendBy === custodyExpiresAt &&
    same(current.eligibility, {
      role: intent.role,
      mode: intent.mode,
      deploymentVersionId: binding.deploymentVersionId,
      decisionOperationId: decision.operationId,
      membershipId: decision.membershipId,
      membershipVersion: decision.membershipVersion,
      recipientPrincipalId: intent.recipientPrincipalId,
      recipientVersionId: intent.deliveryVersionId,
      reviewCommitment: eligibility.recomputedReviewCommitment,
      sources: eligibility.sourceBinding,
      release: eligibility.documentGrantBinding,
      stage: eligibility.stageBinding,
      mailbox: mailbox.binding,
      consentRevisionId: intent.consentRevisionId,
      roster: mailbox.directorBinding,
    })
  );
}

export function separate(
  original: LiveEligibility["transaction"],
  fresh: LiveEligibility["transaction"],
) {
  return (
    original.connectionId !== fresh.connectionId &&
    original.transactionId !== fresh.transactionId
  );
}

export async function confirmMarker(
  custody: DeliveryCustody,
  binding: MailBinding,
  adapters: InitialDeliveryAdapters,
  signal: AbortSignal,
  onCancel: SubscribeInvitationCancellation,
  codeOrigin?: CodeOrigin,
) {
  const command = binding.kind === "invitation" ? "T147" : "T174";
  let staged: { marker: Marker; current: LiveEligibility } | undefined;
  let entered = false;
  let committing = false;
  let closed = false;

  function live(end = Number.MAX_SAFE_INTEGER, checkedAt = 0) {
    if (signal.aborted) denyDelivery();
    custody.check();
    const now = invitationTime.parse(adapters.databaseTimeUpperBound());
    if (now < checkedAt || now >= end || signal.aborted) denyDelivery();
    return now;
  }

  function checked(input: unknown) {
    const current = lockedEligibility.parse(input);
    const { issuance, eligibility, sendBy, endsAt, checkedAt } = current;
    live(sendBy, checkedAt);
    if (
      !same(issuance.binding, binding) ||
      !matchIssuance(custody.original, current, codeOrigin) ||
      eligibility.recipientVersionId !== binding.recipientVersionId ||
      current.assignedFlowId !== binding.assignedFlowId ||
      ("connectionId" in current.issuanceTransaction &&
        !separate(current.issuanceTransaction, current.transaction)) ||
      (binding.scope.purpose === "sign"
        ? eligibility.role !== "signer"
        : eligibility.role !== "viewer" || eligibility.mode !== "standard") ||
      (eligibility.consentRevisionId !== null && !eligibility.roster) ||
      issuance.issuedAt > checkedAt ||
      issuance.expiresAt > endsAt ||
      sendBy >
        Math.min(
          issuance.issuedAt + 30_000,
          issuance.expiresAt,
          issuance.leaseEndsAt,
          current.custodyExpiresAt,
          endsAt,
        )
    ) {
      denyDelivery();
    }
    return current;
  }

  live();
  let outcome: "committed" | "rolled-back" | "unknown" = "unknown";
  try {
    outcome = await adapters.mark(
      binding,
      async (locked) => {
        if (entered || closed) denyDelivery();
        entered = true;
        const current = checked(await locked.lock());
        let submitted = false;
        const request = Object.freeze({
          binding,
          command,
          sendBy: current.sendBy,
        });
        const marker = committedMarker.parse(
          await locked.write(request, () => {
            if (submitted || closed) denyDelivery();
            live(request.sendBy, current.checkedAt);
            submitted = true;
          }),
        );
        const now = live(request.sendBy, current.checkedAt);
        if (
          !submitted ||
          closed ||
          !same(marker.binding, binding) ||
          marker.command !== command ||
          marker.sendBy !== request.sendBy ||
          marker.markedAt < current.checkedAt ||
          marker.markedAt > now
        ) {
          denyDelivery();
        }
        staged = { marker, current };
      },
      () => {
        if (!staged || committing || closed) denyDelivery();
        live(staged.marker.sendBy, staged.marker.markedAt);
        committing = true;
      },
      onCancel,
    );
  } catch {
    // A lost COMMIT acknowledgement may still have committed the staged marker.
  } finally {
    closed = true;
  }

  if (!staged || !committing || outcome === "rolled-back") denyDelivery();
  const { marker, current: beforeCommit } = staged;
  Object.freeze(marker.binding.scope);
  Object.freeze(marker.binding);
  Object.freeze(marker);
  const seenConnections = new Set([beforeCommit.transaction.connectionId]);
  const seenTransactions = new Set([beforeCommit.transaction.transactionId]);

  async function renew(
    requestSignal: AbortSignal,
    subscribe: SubscribeInvitationCancellation,
  ) {
    live(marker.sendBy, marker.markedAt);
    if (requestSignal.aborted) denyDelivery();
    const found = markerRead.parse(
      await adapters.findMarker(marker, subscribe),
    );
    const current = checked(found.current);
    const { transaction } = current;
    if (
      requestSignal.aborted ||
      !same(found.marker, marker) ||
      !same(found.originalTransaction, beforeCommit.transaction) ||
      seenConnections.has(transaction.connectionId) ||
      seenTransactions.has(transaction.transactionId) ||
      !same(current.issuance, beforeCommit.issuance) ||
      !same(current.eligibility, beforeCommit.eligibility) ||
      current.endsAt !== beforeCommit.endsAt ||
      current.sendBy !== marker.sendBy ||
      current.custodyExpiresAt !== beforeCommit.custodyExpiresAt ||
      current.checkedAt < marker.markedAt
    ) {
      denyDelivery();
    }
    seenConnections.add(transaction.connectionId);
    seenTransactions.add(transaction.transactionId);
    return current;
  }

  const current = await renew(signal, onCancel);
  return {
    marker,
    markerTransaction: beforeCommit.transaction,
    current,
    live,
    renew,
  };
}
