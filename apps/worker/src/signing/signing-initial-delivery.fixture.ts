// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import type {
  CodeOrigin,
  InitialDeliveryAdapters,
  LiveEligibility,
  Marker,
  Observation,
  RecordedObservation,
  TransportResult,
} from "../../../../packages/signing/src/delivery/initial-delivery-contracts.ts";
import type { OriginalDelivery } from "../../../../packages/signing/src/delivery/initial-delivery-custody.ts";
import type { SubscribeInvitationCancellation } from "../../../../packages/signing/src/delivery/invitation-contracts.ts";
import { createSigningMailDispatch } from "./signing-mail-dispatch.ts";
import { now, origin } from "./signing-initial-code.fixture.ts";
import {
  listenForSigningMail,
  type makeCertificate,
  recipient,
  relayName,
  sender,
} from "./signing-smtp-loopback-fixture.ts";
import { submitLoopbackSigningMail } from "./signing-smtp-loopback-submit.fixture.ts";

type DispatchAdapters = Parameters<typeof createSigningMailDispatch>[2];
type Transport = NonNullable<
  ReturnType<DispatchAdapters["readQualifiedDeployment"]>
>;

export type Controls = {
  marker?: "lost" | "absent" | "rollback";
  fault?:
    | "abort-stalled-authentication"
    | "revoke-stalled-marker"
    | "abort-stalled-handoff"
    | "throw-at-handoff"
    | "reject-at-handoff"
    | "probe-unauthenticated-handoff"
    | "crossed-code-recipient"
    | "crossed-code-decision"
    | "cancel-at-write"
    | "reuse-marker-connection"
    | "expire-after-marker"
    | "wrong-credential"
    | "wrong-flow"
    | "wrong-mailbox"
    | "supersede-before-mail"
    | "cancel-at-connect"
    | "expire-at-data"
    | "late-after-revocation"
    | "delay-late-handoff"
    | "delay-accepted-handoff"
    | "delay-denied-handoff"
    | "crossed-handoff-evidence"
    | "changing-handoff-evidence"
    | "malformed-handoff-evidence"
    | "crossed-late-evidence"
    | "lose-final-reply"
    | "missing-provider-access"
    | "crossed-journal"
    | "crossed-fence";
  loseSettlement?: boolean;
  rollbackSettlement?: boolean;
  useInvitation?: (invitation: string, issuanceId: string) => void;
  verifyCode?: (code: string) => boolean;
};

function physical() {
  return { connectionId: randomUUID(), transactionId: randomUUID() };
}

export function deliveryFixture(
  certificate: ReturnType<typeof makeCertificate>,
  controls: Controls,
  readCodeOrigin?: () => CodeOrigin | undefined,
) {
  let original: OriginalDelivery | undefined;
  const channel = {};
  const auth = new AbortController();
  const cancellation = new AbortController();
  const audience = randomUUID();
  const invocationId = randomUUID();
  const crossedRecipientVersionId = randomUUID();
  const crossedRecipientPrincipalId = randomUUID();
  const version = randomUUID();
  const observerId = randomUUID();
  const budgetMs = 2_000;
  const stored = new Map<string, RecordedObservation>();
  const attestations: {
    status: Observation["status"];
    evidence: "none" | "exact" | "invalid";
  }[] = [];
  const counts = {
    writes: 0,
    renewals: 0,
    handoff: 0,
    material: 0,
    checked: 0,
    submits: 0,
    connections: 0,
    messages: 0,
    matched: 0,
    historicalReads: 0,
    providerReads: 0,
  };
  let databaseNow = now;
  let locked = false;
  let committed: { current: LiveEligibility; marker: Marker } | undefined;
  let finishedTransport: Promise<void> | undefined;
  let releaseHandoff: (() => void) | undefined;
  let terminalStatus: TransportResult["status"] | undefined;
  let material: Buffer | undefined;
  let cancellationListeners = 0;
  let unauthenticatedTransferDenied = false;

  function hang(
    onCancel: SubscribeInvitationCancellation,
    abort: AbortController,
  ) {
    onCancel(() => {
      cancellationListeners++;
      throw new Error("Synthetic cancellation cleanup threw.");
    });
    onCancel(async () => {
      cancellationListeners++;
      throw new Error("Synthetic cancellation cleanup rejected.");
    });
    queueMicrotask(() => abort.abort());
    return new Promise<never>(() => {});
  }

  function eligibility(binding: Marker["binding"]): LiveEligibility {
    if (!original) throw new Error("Missing original issuance.");
    const transaction = physical();
    if (original.kind === "invitation") {
      const { decision, mailbox, intent } = original.eligibility;
      const sendBy = original.binding.dispatchDeadlineUs / 1_000;
      return {
        transaction,
        issuanceTransaction: original.issuanceTransaction,
        issuance: {
          binding,
          keyVersion: original.eligibility.keyVersion,
          issuedAt: Math.floor(original.issuedAtUs / 1_000),
          expiresAt: original.binding.expiresAtUs / 1_000,
          leaseEndsAt: original.binding.leaseExpiresAtUs / 1_000,
        },
        assignedFlowId: null,
        eligibility: {
          role: intent.role,
          mode: intent.mode,
          deploymentVersionId: original.binding.deploymentVersionId,
          decisionOperationId: decision.operationId,
          membershipId: decision.membershipId,
          membershipVersion: decision.membershipVersion,
          recipientPrincipalId: intent.recipientPrincipalId,
          recipientVersionId: intent.deliveryVersionId,
          reviewCommitment: decision.reviewCommitment,
          sources: original.eligibility.sourceBinding,
          release: original.eligibility.documentGrantBinding,
          stage: original.eligibility.stageBinding,
          mailbox: mailbox.binding,
          consentRevisionId: intent.consentRevisionId,
          roster: mailbox.directorBinding,
        },
        sendBy,
        custodyExpiresAt: sendBy,
        checkedAt: now,
        endsAt: original.eligibility.eligibleUntilUs / 1_000,
        uncertaintyMs: 1,
      };
    }
    const codeOrigin = readCodeOrigin?.();
    if (!codeOrigin) throw new Error("Missing original code parent.");
    const { target, issuedAt, challengeExpiresAt } = original;
    const { parent } = codeOrigin;
    const crossed = controls.fault === "crossed-code-recipient";
    return {
      transaction,
      issuanceTransaction: target.transaction,
      issuance: {
        binding,
        keyVersion: target.identity.invitationKeyVersion,
        issuedAt,
        expiresAt: challengeExpiresAt,
        leaseEndsAt: target.custodyExpiresAt,
      },
      assignedFlowId: target.identity.flowId,
      eligibility: {
        ...parent,
        deploymentVersionId: randomUUID(),
        decisionOperationId:
          controls.fault === "crossed-code-decision"
            ? randomUUID()
            : parent.decisionOperationId,
        recipientPrincipalId: crossed
          ? crossedRecipientPrincipalId
          : parent.recipientPrincipalId,
        recipientVersionId: crossed
          ? crossedRecipientVersionId
          : parent.recipientVersionId,
        sources: "b".repeat(64),
        release: "c".repeat(64),
        stage: "d".repeat(64),
        mailbox: crossed ? "0".repeat(64) : parent.mailbox,
        roster: parent.role === "signer" ? "f".repeat(64) : null,
      },
      sendBy: Math.min(target.custodyExpiresAt, now + 8_000),
      custodyExpiresAt: target.custodyExpiresAt,
      checkedAt: now,
      endsAt: target.identity.authorityExpiresAt,
      uncertaintyMs: 1,
    };
  }

  const adapters: InitialDeliveryAdapters = {
    async authenticate(reference, issuance, onCancel) {
      if (controls.fault === "abort-stalled-authentication") {
        return hang(onCancel, cancellation);
      }
      original = issuance;
      const originalBinding =
        issuance.kind === "invitation"
          ? issuance.binding
          : issuance.target.identity;
      const originalTransaction =
        issuance.kind === "invitation"
          ? issuance.issuanceTransaction
          : issuance.target.transaction;
      if (
        !Object.isFrozen(issuance) ||
        Reflect.has(issuance, "take") ||
        Reflect.has(issuance, "slot") ||
        Reflect.set(originalBinding, "operationId", randomUUID()) ||
        !Object.isFrozen(originalTransaction) ||
        (issuance.kind === "invitation" &&
          (!Object.isFrozen(issuance.eligibility) ||
            !Object.isFrozen(issuance.eligibility.decision) ||
            !Object.isFrozen(issuance.eligibility.mailbox)))
      ) {
        throw new Error("Synthetic issuance binding was mutable.");
      }
      if (reference !== channel) return;
      const recipientVersionId =
        issuance.kind === "invitation"
          ? issuance.binding.deliveryVersionId
          : controls.fault === "crossed-code-recipient"
            ? crossedRecipientVersionId
            : readCodeOrigin?.()?.parent.recipientVersionId;
      return { audience, invocationId, recipientVersionId };
    },
    async readCodeOrigin(target) {
      if (original?.kind === "code" && target === original.target) {
        return readCodeOrigin?.();
      }
    },
    invalidation: () => auth.signal,
    databaseTimeUpperBound: () => databaseNow,
    async authenticateHandoff(reference, binding) {
      if (
        controls.fault === "probe-unauthenticated-handoff" ||
        controls.fault === "malformed-handoff-evidence"
      ) {
        return undefined;
      }
      return reference === channel ? binding : undefined;
    },
    async mark(binding, use, commit, onCancel) {
      if (controls.fault === "revoke-stalled-marker") {
        return hang(onCancel, auth);
      }
      locked = true;
      const current = eligibility(binding);
      let marker: Marker | undefined;
      try {
        await use({
          async lock() {
            const snapshot = structuredClone(current);
            if (controls.fault === "wrong-credential") {
              snapshot.issuance.binding.credentialId = randomUUID();
            }
            if (controls.fault === "wrong-flow") {
              snapshot.assignedFlowId = randomUUID();
            }
            return snapshot;
          },
          async write(request, submit) {
            if (controls.fault === "cancel-at-write") cancellation.abort();
            submit();
            counts.writes++;
            marker = { ...request, markedAt: now };
            return marker;
          },
        });
        commit();
        if (!marker || controls.marker === "rollback") return "rolled-back";
        if (controls.marker !== "absent") committed = { current, marker };
        if (controls.marker) {
          throw new Error("Synthetic marker commit uncertainty.");
        }
        return "committed";
      } finally {
        locked = false;
      }
    },
    async findMarker() {
      counts.renewals++;
      if (!committed || locked) return;
      const current = structuredClone(committed.current);
      if (controls.fault !== "reuse-marker-connection") {
        current.transaction = physical();
      }
      if (controls.fault === "expire-after-marker") {
        databaseNow = current.sendBy;
      }
      if (controls.fault === "supersede-before-mail" && counts.renewals === 3) {
        current.eligibility.stage = "0".repeat(64);
      }
      return {
        marker: committed.marker,
        current,
        originalTransaction: committed.current.transaction,
      };
    },
    async openMailbox(current) {
      if (locked) {
        throw new Error("Mailbox opened during a marker transaction.");
      }
      counts.checked++;
      return {
        version,
        reviewedRecipient: recipient,
        mailboxBinding: current.eligibility.mailbox,
        rosterBinding: current.eligibility.roster,
        recipientVersionId:
          controls.fault === "wrong-mailbox"
            ? randomUUID()
            : current.eligibility.recipientVersionId,
      };
    },
    handoff(reference, expected, onCancel) {
      if (locked || !committed) throw new Error("SMTP preceded marker commit.");
      counts.handoff++;
      if (controls.fault === "abort-stalled-handoff") {
        queueMicrotask(() => cancellation.abort());
        return new Promise<never>(() => {});
      }
      if (controls.fault === "throw-at-handoff") {
        throw new Error("Synthetic handoff threw.");
      }
      if (controls.fault === "reject-at-handoff") {
        return Promise.reject(new Error("Synthetic handoff rejected."));
      }
      if (controls.fault === "probe-unauthenticated-handoff") {
        const premature = expected.takeMaterial(expected.slot);
        unauthenticatedTransferDenied = premature === undefined;
        premature?.bytes.fill(0);
      }
      const { binding } = expected;
      const marker = committed.marker;
      const mode = binding.kind === "invitation" ? "implicit" : "starttls";
      let value = "";
      const submit: Transport["submit"] = (request) => {
        counts.submits++;
        const run = (async () => {
          const landing = binding.scope.purpose === "sign" ? "/s#" : "/v#";
          const body =
            binding.kind === "code" ? value : origin + landing + value;
          const relay = await listenForSigningMail(
            mode,
            certificate,
            "<" + binding.dispatchId + "@" + relayName + ">",
            body,
            controls.fault === "lose-final-reply" ? "lost-final" : undefined,
          );
          value = "";
          let forced: boolean;
          try {
            await submitLoopbackSigningMail(
              { message: request.message, classify: () => "unknown" },
              relay,
              mode,
              [certificate.cert],
              {
                servername: relayName,
                signal: request.signal,
                issuedAt: now,
                budgetMs,
                admitConnection(deadline) {
                  if (controls.fault === "cancel-at-connect") {
                    cancellation.abort();
                  }
                  return request.admitConnection(deadline);
                },
                admitMessage() {
                  if (controls.fault === "expire-at-data") {
                    databaseNow = marker.sendBy;
                  }
                  return request.admitMessage();
                },
                observe(error, result) {
                  if (
                    controls.fault === "late-after-revocation" ||
                    controls.fault === "delay-late-handoff" ||
                    controls.fault === "crossed-late-evidence"
                  ) {
                    auth.abort();
                  }
                  request.observe(error, result);
                  if (controls.fault === "delay-accepted-handoff") {
                    auth.abort();
                  }
                  request.observe(error, result);
                },
              },
            );
          } finally {
            forced = await relay.close();
          }
          if (forced || relay.counts.closed !== relay.counts.connections) {
            throw new Error("Synthetic relay connection did not close.");
          }
          counts.connections += relay.counts.connections;
          counts.messages += relay.counts.messages;
          counts.matched += relay.counts.matchedMessages;
        })();
        finishedTransport = run;
        return run;
      };
      const transport = {
        observation: {
          binding,
          version: expected.deploymentVersionId,
          sender,
          origin,
          budgetMs,
        },
        submit,
      };
      const invalidation = new AbortController();
      const unsubscribe = onCancel(() => invalidation.abort());
      const receive = createSigningMailDispatch(binding, expected.slot, {
        ...expected,
        invalidation: invalidation.signal,
        readQualifiedDeployment: () => transport,
        readDatabaseTimeUpperBound: () => databaseNow,
        takeMaterial(slot) {
          counts.material++;
          const result = expected.takeMaterial(slot);
          material = result?.bytes;
          if (material) {
            value = material.toString("utf8");
            if (binding.kind === "invitation") {
              controls.useInvitation?.(value, binding.issuanceId);
            } else if (controls.verifyCode && !controls.verifyCode(value)) {
              material.fill(0);
              throw new Error("Synthetic code failed issuance matching.");
            }
          }
          return result;
        },
      });
      const result = receive(reference, invalidation.signal).finally(
        unsubscribe,
      );
      if (controls.fault === "delay-denied-handoff") {
        queueMicrotask(() => cancellation.abort());
      }
      return result.then(async (terminal) => {
        switch (controls.fault) {
          case "delay-late-handoff":
          case "delay-accepted-handoff":
          case "delay-denied-handoff":
            terminalStatus = terminal.status;
            await new Promise<void>((resolve) => {
              releaseHandoff = resolve;
            });
            return terminal;
          case "crossed-handoff-evidence":
          case "changing-handoff-evidence":
          case "crossed-late-evidence": {
            const crossed = Object.freeze({
              ...binding,
              dispatchId: randomUUID(),
            });
            if (
              terminal.status === "accepted" &&
              controls.fault === "crossed-handoff-evidence"
            ) {
              return Object.freeze({ ...terminal, binding: crossed });
            }
            if (
              terminal.status === "accepted" &&
              controls.fault === "changing-handoff-evidence"
            ) {
              let first = true;
              return Object.freeze({
                status: terminal.status,
                get binding() {
                  const reported = first ? terminal.binding : crossed;
                  first = false;
                  return reported;
                },
              });
            }
            if (
              terminal.status === "unknown" &&
              controls.fault === "crossed-late-evidence"
            ) {
              return Object.freeze({
                ...terminal,
                async takeLateAcceptance(confirmation: Promise<unknown>) {
                  const accepted =
                    await terminal.takeLateAcceptance(confirmation);
                  return (
                    accepted && Object.freeze({ ...accepted, binding: crossed })
                  );
                },
              });
            }
            break;
          }
          case "malformed-handoff-evidence":
            return Object.freeze({ ...terminal, unexpected: true });
        }
        return terminal;
      });
    },
    async attest(marker, status, evidence) {
      let observed: (typeof attestations)[number]["evidence"] = "none";
      if (evidence) {
        const keys = Object.keys(evidence).sort().join(",");
        const exact =
          evidence.status === "denied"
            ? keys === "status"
            : keys === "binding,status" &&
              Object.isFrozen(evidence.binding) &&
              Object.isFrozen(evidence.binding.scope) &&
              JSON.stringify(evidence.binding) ===
                JSON.stringify(marker.binding);
        observed = Object.isFrozen(evidence) && exact ? "exact" : "invalid";
      }
      attestations.push({ status, evidence: observed });
      return { observerId, evidenceId: randomUUID() };
    },
    async record(observation, retain) {
      if (locked || !committed) {
        throw new Error("Settlement preceded marker commit.");
      }
      const { binding, reviewCommitment, evidenceId } = observation;
      const event = `delivery_${observation.status}` as const;
      const result = {
        observation,
        transaction: physical(),
        journal: {
          companyId: binding.scope.companyId,
          envelopeId: binding.scope.envelopeId,
          assignmentId: binding.scope.assignmentId,
          dispatchId: binding.dispatchId,
          kind: binding.kind,
          type: event,
          sequence: stored.size + 1,
          digest: "a".repeat(64),
          recordedAt: now + 1,
          evidenceId,
          reviewCommitment,
        },
      };
      retain(result);
      if (controls.rollbackSettlement) return;
      stored.set(observation.commandId, structuredClone(result));
      if (controls.loseSettlement) {
        throw new Error("Synthetic settlement acknowledgement loss.");
      }
    },
    async findObservation(observation, forProvider) {
      if (forProvider) {
        counts.providerReads++;
        if (
          auth.signal.aborted ||
          controls.fault === "missing-provider-access"
        ) {
          return;
        }
      } else {
        counts.historicalReads++;
      }
      const result = stored.get(observation.commandId);
      if (!result) return;
      const copy = structuredClone(result);
      if (controls.fault === "crossed-journal") copy.journal.kind = "code";
      if (controls.fault === "crossed-fence") {
        copy.observation.binding.claimFence++;
      }
      return { ...copy, lookupTransaction: physical() };
    },
  };
  return {
    counts,
    history: () =>
      [...stored.values()].map(({ observation }) => observation.status),
    receipts: () =>
      [...stored.values()].filter(({ observation }) => observation.receiptId)
        .length,
    attestations: () => [...attestations],
    channel,
    adapters,
    cancellation: cancellation.signal,
    finishTransport: async () => finishedTransport,
    releaseHandoff: () => releaseHandoff?.(),
    terminalStatus: () => terminalStatus,
    cancellationListeners: () => cancellationListeners,
    unauthenticatedTransferDenied: () => unauthenticatedTransferDenied,
    cleared: () => !material || material.every((byte) => byte === 0),
  };
}
