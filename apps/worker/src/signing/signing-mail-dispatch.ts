// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { prepareSigningMail } from "./signing-mail.ts";

const dispatchLimitMs = 30_000;
const lateEvidenceWindowMs = 5_000;
const time = z.int().nonnegative().max(8_640_000_000_000_000);
const id = z
  .string()
  .length(36)
  .regex(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
const binding = z.strictObject({
  kind: z.enum(["invitation", "code"]),
  scope: z.strictObject({
    companyId: id,
    envelopeId: id,
    reviewRevisionId: id,
    assignmentId: id,
    purpose: z.enum(["sign", "view"]),
    attemptId: z.null(),
  }),
  operationId: id,
  issuanceCommandId: id,
  issuanceId: id,
  claimId: id,
  dispatchId: id,
  workerId: id,
  audience: id,
  servicePrincipalId: id,
  custodyOwnerId: id,
  invocationId: id,
  credentialId: id,
  claimFence: z.int().positive(),
  generation: z.literal(1),
  recipientVersionId: id,
});
const committedDispatch = z.strictObject({
  binding,
  command: z.enum(["T147", "T174"]),
  markedAt: time,
  sendBy: time,
});
const issuance = z.strictObject({
  binding,
  keyVersion: z.int().positive(),
  issuedAt: time,
  expiresAt: time,
  leaseEndsAt: time,
});
const currentCustody = z.strictObject({
  binding,
  expiresAt: time,
});
const currentAuthority = z.strictObject({
  binding,
  version: id,
  reviewedRecipient: z.string().max(254),
  checkedAt: time,
  endsAt: time,
  // Includes DB/observer uncertainty. The receiver adds the whole read bracket.
  uncertaintyMs: z.int().nonnegative().max(dispatchLimitMs),
});
const deployment = z.strictObject({
  binding,
  version: id,
  origin: z.string().max(300),
  sender: z.string().max(254),
  budgetMs: z.int().positive().max(dispatchLimitMs),
});

type Binding = z.output<typeof binding>;
type Prepared = NonNullable<ReturnType<typeof prepareSigningMail>>;
type Evidence = Readonly<{
  status: "accepted" | "unknown";
  binding: Readonly<
    Omit<Binding, "scope"> & { scope: Readonly<Binding["scope"]> }
  >;
}>;
type Result = Evidence | Readonly<{ status: "denied" }>;
type TransportRequest = Readonly<{
  message: Prepared["message"];
  signal: AbortSignal;
  admitConnection: () => boolean;
  admitMessage: () => boolean;
  observe: (error: unknown, result?: unknown) => void;
}>;

type QualifiedTransport = {
  observation: unknown;
  submit: (request: TransportRequest) => Promise<void>;
};

// This is private wiring owned by the worker. The hop supplies only an opaque
// authenticated channel. Proof and material come from separate trusted lanes.
type DispatchAdapters = {
  authenticate: (channel: unknown, signal: AbortSignal) => Promise<unknown>;
  readCommittedDispatch: (signal: AbortSignal) => Promise<unknown>;
  readCurrentIssuance: (signal: AbortSignal) => Promise<unknown>;
  readCurrentAuthority: (signal: AbortSignal) => Promise<unknown>;
  readCurrentCustody: () => { observation: unknown; slot: object } | undefined;
  readQualifiedDeployment: () => QualifiedTransport | undefined;
  readDatabaseTimeUpperBound: () => number | undefined;
  // Track revocation, scope, clock continuity and qualification loss through
  // transport. Capture the signal before the first current authorization read.
  invalidation: AbortSignal;
  takeMaterial: (slot: object) => Buffer | undefined;
  discardMaterial: (slot: object) => void;
  observeLate: (evidence: Evidence) => void;
};

const consumedSlots = new WeakSet<object>();
const denied = Object.freeze({ status: "denied" } as const);

function sameObservation(left: object, right: object) {
  // All inputs are bounded, canonical Zod projections from private adapters.
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Bind the receiving closure to the original worker's in-memory custody slot. */
export function createSigningMailDispatch(
  originalBinding: unknown,
  originalSlot: object,
  adapters: DispatchAdapters,
) {
  const original = binding.safeParse(originalBinding);
  if (!original.success) return () => Promise.resolve(denied);
  const expected = original.data;
  Object.freeze(expected.scope);
  Object.freeze(expected);
  return function receive(
    channel: unknown,
    cancellation: AbortSignal,
  ): Promise<Result> {
    if (consumedSlots.has(originalSlot)) return Promise.resolve(denied);
    consumedSlots.add(originalSlot);

    return new Promise<Result>((resolve) => {
      const started = performance.now();
      const controller = new AbortController();
      const signal = AbortSignal.any([
        controller.signal,
        cancellation,
        adapters.invalidation,
      ]);
      let deadline = started + dispatchLimitMs;
      let sendBy = 0;
      let lastCheckedAt = 0;
      let timer: ReturnType<typeof setTimeout>;
      let lateTimer: ReturnType<typeof setTimeout> | undefined;
      let lateDeadline = Number.POSITIVE_INFINITY;
      let connected = false;
      let sending = false;
      let outcome: Result["status"] | undefined;
      let classifier: Prepared["classify"] | undefined;

      function evidence(status: Evidence["status"]): Evidence {
        return Object.freeze({ status, binding: expected });
      }

      function forgetClassifier() {
        clearTimeout(lateTimer);
        classifier = undefined;
      }

      function finish(status: Result["status"]) {
        if (outcome !== undefined) return;
        outcome = status;
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        try {
          adapters.discardMaterial(originalSlot);
        } catch {
          // The custody adapter must also destroy its buffer on invalidation.
        }
        resolve(status === "denied" ? denied : evidence(status));
        if (status === "unknown" && sending && classifier) {
          lateDeadline = performance.now() + lateEvidenceWindowMs;
          lateTimer = setTimeout(forgetClassifier, lateEvidenceWindowMs);
        } else {
          forgetClassifier();
        }
        controller.abort();
      }

      function stop() {
        finish(connected ? "unknown" : "denied");
      }

      function capDeadline(cap: number) {
        deadline = Math.min(deadline, cap);
        clearTimeout(timer);
        timer = setTimeout(
          stop,
          Math.max(0, Math.ceil(deadline - performance.now())),
        );
      }

      function active(remainingMs = 0) {
        if (
          outcome !== undefined ||
          signal.aborted ||
          performance.now() + remainingMs >= deadline
        ) {
          return false;
        }
        const now = time.safeParse(adapters.readDatabaseTimeUpperBound());
        return (
          now.success &&
          now.data >= lastCheckedAt &&
          now.data + remainingMs < sendBy &&
          !signal.aborted &&
          performance.now() + remainingMs < deadline
        );
      }

      function match<T extends { binding: Binding }>(
        schema: z.ZodType<T>,
        input: unknown,
      ): T | undefined {
        const parsed = schema.safeParse(input);
        return parsed.success && sameObservation(parsed.data.binding, expected)
          ? parsed.data
          : undefined;
      }

      function readCustody() {
        const held = adapters.readCurrentCustody();
        return held?.slot === originalSlot
          ? match(currentCustody, held.observation)
          : undefined;
      }

      function readDeployment() {
        const transport = adapters.readQualifiedDeployment();
        const profile = match(deployment, transport?.observation);
        if (profile && typeof transport?.submit === "function") {
          return { profile, submit: transport.submit };
        }
      }

      async function inspect() {
        const anchor = performance.now();
        const [attempt, issued, authorized] = await Promise.all([
          adapters.readCommittedDispatch(signal),
          adapters.readCurrentIssuance(signal),
          adapters.readCurrentAuthority(signal),
        ]);
        if (signal.aborted) return undefined;
        const marker = match(committedDispatch, attempt);
        const credential = match(issuance, issued);
        const permission = match(currentAuthority, authorized);
        const held = readCustody();
        const transport = readDeployment();
        if (!marker || !credential || !permission || !held || !transport) {
          return undefined;
        }

        const { issuedAt, expiresAt, leaseEndsAt } = credential;
        const { checkedAt, endsAt, uncertaintyMs } = permission;
        const command = expected.kind === "invitation" ? "T147" : "T174";
        const latestSendBy = Math.min(
          issuedAt + dispatchLimitMs,
          expiresAt,
          endsAt,
          leaseEndsAt,
          held.expiresAt,
        );
        if (
          marker.command !== command ||
          issuedAt > marker.markedAt ||
          marker.markedAt > checkedAt ||
          expiresAt > endsAt ||
          marker.sendBy > latestSendBy
        ) {
          return undefined;
        }

        lastCheckedAt = Math.max(checkedAt, lastCheckedAt);
        sendBy = sendBy === 0 ? marker.sendBy : Math.min(sendBy, marker.sendBy);
        capDeadline(anchor + sendBy - checkedAt - uncertaintyMs);
        if (!active(transport.profile.budgetMs)) return undefined;
        return { marker, credential, permission, held, transport, anchor };
      }

      async function execute() {
        const peer = await adapters.authenticate(channel, signal);
        const authenticated = binding.safeParse(peer);
        if (
          signal.aborted ||
          !authenticated.success ||
          !sameObservation(authenticated.data, expected)
        ) {
          return stop();
        }
        const first = await inspect();
        if (!first || !active(first.transport.profile.budgetMs)) return stop();
        const { credential, permission, held, transport } = first;
        const { profile, submit } = transport;
        const final = await inspect();
        if (
          !final ||
          !sameObservation(final.marker, first.marker) ||
          !sameObservation(final.credential, credential) ||
          !sameObservation(final.transport.profile, profile) ||
          final.transport.submit !== submit ||
          !sameObservation(final.held, held) ||
          final.permission.checkedAt < permission.checkedAt ||
          final.permission.version !== permission.version ||
          final.permission.endsAt !== permission.endsAt ||
          final.permission.reviewedRecipient !== permission.reviewedRecipient
        ) {
          return stop();
        }

        const material = adapters.takeMaterial(originalSlot);
        let mail: ReturnType<typeof prepareSigningMail>;
        try {
          if (!material || material.length > 329 || !active(profile.budgetMs)) {
            return stop();
          }
          const domain = profile.sender.slice(profile.sender.indexOf("@") + 1);
          const { dispatchId, kind, credentialId, claimFence, generation } =
            expected;
          const identity = {
            dispatchId,
            kind,
            credentialId,
            claimFence,
            generation,
          };
          mail = prepareSigningMail(
            {
              ...identity,
              scope: expected.scope,
              keyVersion: credential.keyVersion,
              origin: profile.origin,
              sender: profile.sender,
              reviewedRecipient: permission.reviewedRecipient,
              messageId: `<${dispatchId}@${domain}>`,
              issuedAt: credential.issuedAt,
              checkedAt: final.permission.checkedAt,
              expiresAt: credential.expiresAt,
              authorityEndsAt: permission.endsAt,
              leaseEndsAt: credential.leaseEndsAt,
              sendBy,
              elapsedUpperBoundMs:
                Math.ceil(performance.now() - final.anchor) +
                final.permission.uncertaintyMs,
              transportBudgetMs: profile.budgetMs,
            },
            { ...identity, value: material.toString("utf8") },
          );
        } finally {
          material?.fill(0);
        }
        if (!mail || !active(profile.budgetMs)) return stop();

        function beforeEffect(remainingMs: number) {
          try {
            const latestTransport = readDeployment();
            const latestCustody = readCustody();
            return (
              !!latestTransport &&
              latestTransport.submit === submit &&
              sameObservation(latestTransport.profile, profile) &&
              !!latestCustody &&
              sameObservation(latestCustody, held) &&
              active(remainingMs)
            );
          } catch {
            return false;
          }
        }

        classifier = mail.classify;
        const submission = submit({
          message: mail.message,
          signal,
          admitConnection() {
            if (connected || !beforeEffect(profile.budgetMs)) return false;
            capDeadline(performance.now() + profile.budgetMs);
            connected = active();
            return connected;
          },
          admitMessage() {
            if (!connected || sending || !beforeEffect(0)) return false;
            sending = true;
            return true;
          },
          observe(error, result) {
            if (!sending || !classifier || performance.now() >= lateDeadline) {
              return;
            }
            const acceptance = classifier(error, result);
            forgetClassifier();
            if (acceptance === "accepted" && beforeEffect(0)) {
              finish("accepted");
            } else {
              finish("unknown");
              if (acceptance === "accepted" && outcome === "unknown") {
                try {
                  adapters.observeLate(evidence("accepted"));
                } catch {
                  // A failure in the independent observer cannot reopen the slot.
                }
              }
            }
          },
        });
        mail = undefined;
        await submission;
      }

      capDeadline(deadline);
      signal.addEventListener("abort", stop, { once: true });
      if (signal.aborted) return stop();
      void execute().then(stop, stop);
    });
  };
}
