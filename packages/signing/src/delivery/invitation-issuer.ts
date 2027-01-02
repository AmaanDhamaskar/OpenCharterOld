// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { loadGuestCredentials } from "../guest-credentials.ts";
import {
  checkClaim,
  checkEligibility,
  checkIssuance,
  invitationUs,
  same,
} from "./invitation-checks.ts";
import {
  checkedClaim,
  checkedDispatch,
  checkedIssuance,
  claimReceipt,
  committedClaim,
  committedIssuance,
  invitationId,
  invitationOperation,
  issuanceReceipt,
  type ClaimCommand,
  type DispatchBinding,
  type Eligibility,
  type InvitationAdapters,
  type IssuanceCommand,
} from "./invitation-contracts.ts";
import { commitInvitationStep } from "./invitation-transaction.ts";
import { deny, invitationWindow } from "./invitation-window.ts";

type Owner = {
  window: ReturnType<typeof invitationWindow>;
  credential?: string;
  binding?: DispatchBinding;
  issuedAtUs?: number;
  consuming?: boolean;
};

const unavailable = "unavailable" as const;

export function createInitialInvitationIssuer(
  adapters: InvitationAdapters,
  worker: { instanceId: string; principalId: string; keyVersion: number },
) {
  const instanceId = invitationId.parse(worker.instanceId);
  const principalId = invitationId.parse(worker.principalId);
  const { keyVersion } = worker;
  const credentials = loadGuestCredentials(keyVersion);
  const owners = new Map<string, Owner>();
  const shutdown = new AbortController();

  async function issue(reference: unknown, signal: AbortSignal) {
    if (shutdown.signal.aborted) return unavailable;
    let releaseOwner: (() => void) | undefined;
    const window = invitationWindow(
      () => adapters.clock(),
      AbortSignal.any([signal, shutdown.signal]),
      () => releaseOwner?.(),
    );
    let retained = false;
    try {
      const operation = Object.freeze(
        invitationOperation.parse(
          await window.observe(() =>
            adapters.authenticate(reference, window.signal),
          ),
        ),
      );
      if (
        operation.workerInstanceId !== instanceId ||
        operation.workloadPrincipalId !== principalId ||
        operation.claimCommandId === operation.closureCommandId ||
        shutdown.signal.aborted
      ) {
        deny();
      }
      window.tighten(operation.expiresAtUs);

      const key = operation.companyId + "/" + operation.operationId;
      if (owners.has(key)) deny();
      const owner: Owner = { window };
      owners.set(key, owner);
      releaseOwner = () => {
        owner.credential = undefined;
        owner.binding = undefined;
        if (owners.get(key) === owner) owners.delete(key);
      };

      let eligible: Eligibility | undefined;
      const claim = await commitInvitationStep(
        operation,
        window,
        (scope, execute, beforeCommit, stop) =>
          adapters.claim(scope, execute, beforeCommit, stop),
        (input) => {
          const { transaction, eligibility, nextFence } =
            checkedClaim.parse(input);
          checkEligibility(operation, eligibility, keyVersion);
          window.check(eligibility.checkedAtUs);
          window.tighten(
            Math.min(
              eligibility.eligibleUntilUs,
              eligibility.credentialUntilUs,
            ),
          );
          eligible = eligibility;
          const command: ClaimCommand = Object.freeze({
            companyId: operation.companyId,
            operationId: operation.operationId,
            claimCommandId: operation.claimCommandId,
            workerInstanceId: instanceId,
            fence: nextFence,
          });
          return {
            transaction,
            command,
            readReceipt(value) {
              const receipt = claimReceipt.parse(value);
              checkClaim(receipt, command, eligibility, window.check());
              window.tighten(receipt.leaseExpiresAtUs);
              return receipt;
            },
          };
        },
        committedClaim.parse,
      );
      if (!eligible) deny();

      const { receipt } = claim;
      const { intent } = eligible;
      const endMs = Math.floor(
        Math.min(
          receipt.claimedAtUs + invitationUs,
          eligible.credentialUntilUs,
          eligible.eligibleUntilUs,
        ) / 1000,
      );
      const dispatchDeadlineUs = Math.min(
        endMs * 1000,
        operation.expiresAtUs,
        eligible.eligibleUntilUs,
        receipt.leaseExpiresAtUs,
      );
      const nowUs = window.tighten(dispatchDeadlineUs);
      function holdCredential() {
        const prepared = credentials.issueInvitation(
          {
            companyId: intent.companyId,
            envelopeId: intent.envelopeId,
            reviewRevisionId: intent.reviewRevisionId,
            assignmentId: intent.assignmentId,
            purpose: intent.purpose,
            attemptId: null,
          },
          endMs,
          Math.ceil(nowUs / 1000),
        );
        owner.credential = prepared.credential;
        return prepared.verifier;
      }
      const verifier = holdCredential();
      const ownerId = randomUUID();
      const original = eligible;
      const issuance = await commitInvitationStep(
        operation,
        window,
        (scope, execute, beforeCommit, stop) =>
          adapters.issue(ownerId, scope, execute, beforeCommit, stop),
        (input) => {
          const { transaction, eligibility, latestClaim } =
            checkedIssuance.parse(input);
          checkEligibility(operation, eligibility, keyVersion);
          window.check(eligibility.checkedAtUs);
          if (
            !same(eligibility, {
              ...original,
              checkedAtUs: eligibility.checkedAtUs,
            }) ||
            eligibility.checkedAtUs < receipt.claimedAtUs ||
            !same(latestClaim, receipt) ||
            transaction.connectionId === claim.transaction.connectionId ||
            transaction.transactionId === claim.transaction.transactionId
          ) {
            deny();
          }

          const command: IssuanceCommand = Object.freeze({
            companyId: operation.companyId,
            operationId: operation.operationId,
            claimCommandId: operation.claimCommandId,
            workerInstanceId: instanceId,
            fence: receipt.fence,
            closureCommandId: operation.closureCommandId,
            envelopeId: intent.envelopeId,
            reviewRevisionId: intent.reviewRevisionId,
            assignmentId: intent.assignmentId,
            purpose: intent.purpose,
            mode: intent.mode,
            role: intent.role,
            keyVersion,
            expiresAtUs: endMs * 1000,
            dispatchDeadlineUs,
            verifier,
          });

          return {
            transaction,
            command,
            readReceipt(value) {
              const result = issuanceReceipt.parse(value);
              checkIssuance(
                result,
                command,
                receipt,
                eligibility,
                ownerId,
                window.check(),
              );
              return result;
            },
          };
        },
        committedIssuance.parse,
      );

      const { closure, credential, custody } = issuance.receipt;
      window.check(closure.issuedAtUs);
      if (!owner.credential || owners.get(key) !== owner) deny();
      owner.binding = Object.freeze({
        companyId: closure.companyId,
        operationId: closure.operationId,
        claimCommandId: closure.claimCommandId,
        workerInstanceId: closure.workerInstanceId,
        fence: closure.fence,
        closureCommandId: closure.closureCommandId,
        issuanceId: closure.issuanceId,
        ownerId,
        deploymentVersionId: operation.deploymentVersionId,
        workloadPrincipalId: principalId,
        envelopeId: intent.envelopeId,
        reviewRevisionId: intent.reviewRevisionId,
        assignmentId: intent.assignmentId,
        purpose: intent.purpose,
        mode: intent.mode,
        role: intent.role,
        recipientPrincipalId: intent.recipientPrincipalId,
        deliveryVersionId: intent.deliveryVersionId,
        generation: intent.generation,
        expiresAtUs: credential.expiresAtUs,
        leaseExpiresAtUs: custody.leaseExpiresAtUs,
        dispatchDeadlineUs,
      });
      owner.issuedAtUs = closure.issuedAtUs;
      retained = true;
      return "retained" as const;
    } catch {
      return unavailable;
    } finally {
      if (!retained) window.dispose();
    }
  }

  async function consume(
    companyId: string,
    operationId: string,
    reference: unknown,
    signal: AbortSignal,
  ) {
    // This selects a slot. The configured T147 adapter authenticates the handoff.
    if (
      !invitationId.safeParse(companyId).success ||
      !invitationId.safeParse(operationId).success
    ) {
      return unavailable;
    }
    const owner = owners.get(companyId + "/" + operationId);
    if (!owner?.binding || owner.issuedAtUs === undefined || owner.consuming) {
      return unavailable;
    }
    owner.consuming = true;
    const { binding, issuedAtUs, window } = owner;
    try {
      const stop = AbortSignal.any([window.signal, signal]);
      const dispatch = checkedDispatch.parse(
        await window.observe(
          () => adapters.confirmDispatch(reference, binding, stop),
          stop,
        ),
      );
      if (!same(binding, dispatch.binding) || dispatch.checkedAtUs < issuedAtUs)
        deny();
      window.check(dispatch.checkedAtUs);
      const credential = owner.credential;
      if (!credential || stop.aborted) deny();
      // Keep the slot reserved through handoff before notifying abort listeners.
      adapters.acceptDispatch(dispatch.dispatchId, binding, credential);
      return "consumed" as const;
    } catch {
      return unavailable;
    } finally {
      window.dispose();
    }
  }

  function dispose() {
    shutdown.abort();
  }

  return Object.freeze({ issue, consume, dispose });
}
