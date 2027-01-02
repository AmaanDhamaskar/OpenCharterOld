// SPDX-License-Identifier: AGPL-3.0-or-later

import { vi } from "vitest";
import type {
  ClaimReceipt,
  Eligibility,
  InvitationAdapters,
  IssuanceCommand,
} from "./invitation-contracts.ts";

export function id(value: number) {
  return "00000000-0000-4000-8000-" + String(value).padStart(12, "0");
}

export function fixture(purpose: "sign" | "view" = "sign") {
  const startUs = 1_800_000_000_000_000;
  let nowUs = startUs;
  let continuityId = id(20);
  const worker = { instanceId: id(2), principalId: id(3), keyVersion: 7 };
  const operation = {
    companyId: id(1),
    operationId: id(4),
    claimCommandId: id(5),
    closureCommandId: id(6),
    workerInstanceId: worker.instanceId,
    workloadPrincipalId: worker.principalId,
    deploymentVersionId: id(7),
    expiresAtUs: startUs + 10_000_000,
  };
  const scope = {
    companyId: operation.companyId,
    envelopeId: id(8),
    reviewRevisionId: id(9),
    reviewRevisionNumber: 2,
    mode: purpose === "sign" ? ("sealed" as const) : ("standard" as const),
  };
  const assignment = {
    assignmentId: id(10),
    recipientPrincipalId: id(11),
    deliveryVersionId: id(12),
    purpose,
    role: purpose === "sign" ? ("signer" as const) : ("viewer" as const),
  };
  const action = purpose === "sign" ? "approve_send" : "approve_share";
  const basis: Eligibility = {
    operation,
    decision: {
      ...scope,
      operationId: id(13),
      action,
      purpose,
      invitationSetVersion: 1,
      membershipId: id(14),
      administratorId: id(15),
      membershipVersion: "2027-01-01T00:00:00.000001Z",
      reviewCommitment: "a".repeat(64),
      eventSequence: 1,
      eventDigest: "b".repeat(64),
      evidenceId: id(16),
    },
    intent: {
      ...scope,
      ...assignment,
      operationId: operation.operationId,
      decisionOperationId: id(13),
      authorizingAction: action,
      authorizingMembershipId: id(14),
      invitationSetVersion: 1,
      generation: 1,
      attemptId: null,
      attemptAuthorizationId: null,
      predecessorId: null,
      consentRevisionId: purpose === "sign" ? id(17) : null,
    },
    liveAssignment: { ...scope, ...assignment },
    checkedAtUs: startUs,
    eligibleUntilUs: startUs + 172_800_000_000,
    credentialUntilUs: startUs + 172_800_000_000,
    keyVersion: worker.keyVersion,
    recomputedReviewCommitment: "a".repeat(64),
    sourceBinding: "c".repeat(64),
    documentGrantBinding: "d".repeat(64),
    stageBinding: "e".repeat(64),
    mailbox: {
      deliveryVersionId: assignment.deliveryVersionId,
      binding: "f".repeat(64),
      directorBinding: purpose === "sign" ? "1".repeat(64) : null,
    },
  };
  let claim: ClaimReceipt | undefined;
  const transaction = (number: number) => ({
    connectionId: id(number * 2 + 30),
    transactionId: id(number * 2 + 31),
  });
  const issuanceId = id(40);
  const state = {
    claimWrites: 0,
    issueWrites: 0,
    claimCommits: 0,
    issueCommits: 0,
    command: undefined as IssuanceCommand | undefined,
  };
  const hooks = {
    authenticate: (value: typeof operation): unknown => value,
    checkClaim: (value: Eligibility): unknown => value,
    checkIssue: (value: Eligibility): unknown => value,
    latestClaim: (value: ClaimReceipt): unknown => value,
    claimReply: (value: unknown): unknown => value,
    issueReply: (value: unknown): unknown => value,
    issueWrite: (value: unknown): unknown => value,
    beforeClaimWrite: () => {},
    beforeClaimCommit: () => {},
    claimCommit: async (): Promise<void> => {},
    issueCommit: async (): Promise<void> => {},
  };

  const acceptDispatch = vi.fn<InvitationAdapters["acceptDispatch"]>();
  const adapters: InvitationAdapters = {
    async authenticate(reference) {
      return reference === id(21) ? hooks.authenticate(operation) : undefined;
    },
    clock() {
      return { continuityId, upperBoundUs: nowUs };
    },
    async claim(_operation, execute, beforeCommit) {
      const physical = transaction(1);
      let staged: ClaimReceipt | undefined;
      await execute({
        async lock() {
          return {
            transaction: physical,
            eligibility: hooks.checkClaim({ ...basis, checkedAtUs: nowUs }),
            nextFence: 3,
          };
        },
        async write(command, submit) {
          hooks.beforeClaimWrite();
          submit();
          state.claimWrites++;
          staged = {
            ...command,
            claimedAtUs: nowUs,
            leaseExpiresAtUs: nowUs + 5_000_000,
          };
          return staged;
        },
      });
      hooks.beforeClaimCommit();
      beforeCommit();
      await hooks.claimCommit();
      state.claimCommits++;
      claim = staged;
      return hooks.claimReply({ transaction: physical, receipt: claim });
    },
    async issue(ownerId, _operation, execute, beforeCommit) {
      if (!claim) throw new Error("No confirmed claim in fixture.");
      const physical = transaction(2);
      const latest = claim;
      let staged: unknown;
      await execute({
        async lock() {
          return {
            transaction: physical,
            eligibility: hooks.checkIssue({ ...basis, checkedAtUs: nowUs }),
            latestClaim: hooks.latestClaim(latest),
          };
        },
        async write(command, submit) {
          submit();
          state.issueWrites++;
          state.command = command;
          const scope = {
            companyId: command.companyId,
            operationId: command.operationId,
            closureCommandId: command.closureCommandId,
            issuanceId,
          };
          const closure = {
            ...scope,
            claimCommandId: command.claimCommandId,
            workerInstanceId: command.workerInstanceId,
            fence: command.fence,
          };
          staged = hooks.issueWrite({
            credential: {
              ...scope,
              envelopeId: command.envelopeId,
              reviewRevisionId: command.reviewRevisionId,
              assignmentId: command.assignmentId,
              purpose: command.purpose,
              mode: command.mode,
              role: command.role,
              keyVersion: command.keyVersion,
              expiresAtUs: command.expiresAtUs,
              verifierMatched: true,
            },
            closure: {
              ...closure,
              outcome: "issued",
              issuedAtUs: nowUs,
              dispatchDeadlineUs: command.dispatchDeadlineUs,
            },
            custody: {
              ...closure,
              ownerId,
              leaseExpiresAtUs: latest.leaseExpiresAtUs,
              dispatchDeadlineUs: command.dispatchDeadlineUs,
            },
            audit: {
              ...closure,
              auditId: id(41),
              ownerId,
              decisionOperationId: basis.decision.operationId,
            },
          });
          return staged;
        },
      });
      beforeCommit();
      await hooks.issueCommit();
      state.issueCommits++;
      return hooks.issueReply({ transaction: physical, receipt: staged });
    },
    async confirmDispatch(reference, binding) {
      if (reference !== id(22)) return undefined;
      return { binding, dispatchId: id(42), checkedAtUs: nowUs };
    },
    acceptDispatch,
  };

  return {
    adapters,
    worker,
    operation,
    state,
    hooks,
    startUs,
    acceptDispatch,
    issueRef: id(21),
    dispatchRef: id(22),
    advance(us: number) {
      nowUs += us;
    },
    stepClock() {
      continuityId = id(99);
    },
  };
}
