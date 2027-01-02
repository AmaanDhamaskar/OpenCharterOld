// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import type {
  CodeOrigin,
  InitialDeliveryAdapters,
} from "../../../../packages/signing/src/delivery/initial-delivery-contracts.ts";
import type {
  InitialDeliveryStatus,
  RetainedCodeDelivery,
} from "../../../../packages/signing/src/delivery/initial-delivery-custody.ts";
import { loadGuestCredentials } from "../../../../packages/signing/src/guest-credentials.ts";
import { loadGuestProofs } from "../../../../packages/signing/src/guest-proofs/worker.ts";
import type {
  PrepareArguments,
  RedemptionAdapter,
} from "../../../../packages/signing/src/guest-redemption/contracts.ts";
import { loadGuestRedemptionWorker } from "../../../../packages/signing/src/guest-redemption/worker.ts";

export const now = 1_800_000_000_000;
export const origin = "https://charter.example";

type InvitationInput = {
  value: string;
  companyId: string;
  issuanceId: string;
  keyVersion: number;
};

export async function retainFirstCode(
  purpose: "sign" | "view",
  invitation?: InvitationInput,
  controls: {
    lostCommit?: boolean;
    beforeRelease?: "expire" | "retire";
    configureDelivery?: (
      readOrigin: () => CodeOrigin | undefined,
    ) => InitialDeliveryAdapters;
    onRegister?: (
      delivery: RetainedCodeDelivery,
    ) => Promise<InitialDeliveryStatus>;
  } = {},
) {
  const companyId = invitation?.companyId ?? randomUUID();
  const invitationKeyVersion = invitation?.keyVersion ?? 7;
  const proofKeyGeneration = 2;
  const authorityExpiresAt = now + 600_000;
  const servicePrincipalId = randomUUID();
  const workerInstanceId = randomUUID();
  const credentials = loadGuestCredentials(invitationKeyVersion);
  const proofs = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: proofKeyGeneration,
  });
  const family = purpose === "sign" ? "signer" : "viewer";
  const start = proofs.issueStart(family, now);
  const { flowId } = start.tab;
  const value =
    invitation?.value ??
    credentials.issueInvitation(
      {
        companyId,
        envelopeId: randomUUID(),
        reviewRevisionId: randomUUID(),
        assignmentId: randomUUID(),
        purpose,
        attemptId: null,
      },
      now + 60_000,
      now,
    ).credential;
  const verified = credentials.verifyInvitation(value, companyId, purpose, now);
  if (!verified) throw new Error("Synthetic invitation did not verify.");

  const { binding, current } = start.durable;
  const expiresAt = Math.min(authorityExpiresAt, binding.expiresAt);
  const transaction = {
    backendPid: 10,
    xid: "42",
    loginRole: "signing_worker",
  };
  const invitationId = invitation?.issuanceId ?? randomUUID();
  const continuationId = randomUUID();
  let databaseNow = now;
  let held: RetainedCodeDelivery | undefined;
  let work: { args: PrepareArguments; verifier: string } | undefined;
  let committedOrigin: CodeOrigin | undefined;
  let proposed: Promise<InitialDeliveryStatus> | undefined;
  const parent: CodeOrigin["parent"] = {
    role: purpose === "sign" ? "signer" : "viewer",
    mode: "standard",
    decisionOperationId: randomUUID(),
    membershipId: randomUUID(),
    membershipVersion: "2027-01-01T00:00:00.000001Z",
    recipientPrincipalId: randomUUID(),
    recipientVersionId: randomUUID(),
    reviewCommitment: "a".repeat(64),
    mailbox: "e".repeat(64),
    consentRevisionId: purpose === "sign" ? randomUUID() : null,
  };

  const adapter: RedemptionAdapter = {
    readState: () => ({
      now: databaseNow,
      invitationKeyVersion,
      proofKeyGeneration,
      authorityExpiresAt,
    }),
    async readStart() {
      return start.durable;
    },
    async runFirstCodeTransaction(use) {
      let input: PrepareArguments | undefined;
      let verifier: string | undefined;
      const authority = { confirmed: true, checkedAt: now, expiresAt };
      const authorization = await use({
        async prepare(args) {
          input = args;
          return {
            arrivedAt: performance.now(),
            transaction,
            row: {
              continuationId,
              invitationId,
              checkedAt: now,
              admissionExpiresAt: Math.min(expiresAt, verified.expiresAt),
              challengeExpiresAt: expiresAt,
              startedAt: binding.startedAt,
              expiresAt: binding.expiresAt,
              cookieVerifier: binding.cookieVerifier,
              tabVerifier: binding.tabVerifier,
              redeemVerifier: current.redeem,
              continueVerifier: current.continue,
              logoutVerifier: current.logout,
            },
          };
        },
        async checkAuthority(target) {
          return {
            ...target,
            authority,
            stage: authority,
            contact: authority,
            source: authority,
            release: authority,
          };
        },
        async issue(target, request, submit) {
          submit();
          verifier = request.challengeVerifier;
          return {
            target,
            command: "issue_signing_guest_first_code",
            issuedAt: now,
            challengeExpiresAt: expiresAt,
            bundleExpiresAt: expiresAt,
          };
        },
        async finish(target, _request, submit) {
          submit();
          return { target, command: "finish_signing_guest_first_code" };
        },
      });
      authorization.requireLive();
      if (!input || !verifier) {
        throw new Error("Incomplete synthetic issuance.");
      }
      work = { args: input, verifier };
      committedOrigin = structuredClone({
        target: authorization.target,
        parent,
      });
      if (controls.lostCommit) {
        throw new Error("Synthetic commit acknowledgement loss.");
      }
      return {
        target: authorization.target,
        commandTag: "COMMIT",
        readyStatus: "I",
      };
    },
  };
  const delivery = controls.configureDelivery?.(() => committedOrigin);
  const worker = loadGuestRedemptionWorker(
    {
      companyId,
      origin,
      invitationKeyVersion,
      proofKeyGeneration,
      servicePrincipalId,
      workerInstanceId,
    },
    adapter,
    delivery && {
      adapters: delivery,
      onRetained(retained) {
        held = retained;
        proposed = controls.onRegister?.(retained);
        if (controls.beforeRelease === "expire") {
          databaseNow = retained.original.target.custodyExpiresAt;
        }
        if (controls.beforeRelease === "retire") retireObservation?.();
        return undefined;
      },
    },
  );
  const observation = worker({
    command: "redeem",
    invitation: value,
    request: {
      origin,
      flowId,
      challengeId: null,
      cookie: start.cookie,
      tab: start.tab.proof,
      proof: start.tab.commands.redeem,
    },
  });
  const retireObservation = observation?.abort;
  const response = await observation?.complete();
  return {
    held,
    response,
    beforeRelease: await proposed,
    matchesCode(code: string) {
      if (!work) return false;
      return credentials.verifyCode(
        code,
        {
          scope: work.args.scope,
          challengeId: work.args.challengeId,
          invitationVerifier: verified.verifier,
          expiresAt,
        },
        work.verifier,
        now,
      );
    },
  };
}
