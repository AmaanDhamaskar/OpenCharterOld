// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { loadGuestCredentials } from "../guest-credentials.ts";
import {
  bindingWindow,
  generation,
  type Live,
} from "../guest-proofs/contracts.ts";
import type { Slot } from "../guest-proofs/verified-contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { custodyWindow, transaction } from "../guest-redemption/contracts.ts";
import {
  verificationResultDigest,
  verifyHandoff,
  type VerificationResult,
  type VerifyWorker,
} from "./contracts.ts";
import {
  resolveVerificationReceipt,
  type RecoveryRequest,
} from "./receipt-recovery.ts";
import {
  admission,
  commit,
  committed,
  configuration,
  finished,
  prepared,
  pending,
  uncertainCommit,
  type Configuration,
  type Finish,
  type Pending,
  type Transaction,
  type VerificationAdapter,
} from "./worker-contracts.ts";

const comparisonWindow = 500;
const challengeFailureLimit = 5;

function requireEvidence(condition: unknown): asserts condition {
  if (!condition) throw new Error("Guest verification unavailable.");
}

function remainingFailures(live: Pending["live"]) {
  return (
    live.challengeFailures < challengeFailureLimit &&
    live.assignmentFailures < 10
  );
}

function checkPending(
  state: Pending,
  settings: Configuration,
  selector: { flowId: string; challengeId: string },
  now: number,
): Live {
  const { binding, current, live } = state;
  const { context } = current;
  const { challenge, scope, authorityExpiresAt } = live;
  requireEvidence(
    binding.companyId === settings.companyId &&
      binding.origin === settings.origin &&
      binding.flowId === selector.flowId &&
      context.flowId === selector.flowId &&
      binding.family === live.family &&
      (scope.purpose === "sign") === (live.family === "signer") &&
      binding.keyGeneration === settings.proofKeyGeneration &&
      live.proofKeyGeneration === settings.proofKeyGeneration &&
      live.credentialKeyVersion === settings.credentialKeyVersion &&
      scope.companyId === settings.companyId &&
      same(challenge.scope, scope) &&
      same(context.challenge, challenge) &&
      challenge.challengeId === selector.challengeId &&
      binding.startedAt <= challenge.issuedAt &&
      challenge.issuedAt < challenge.invitationExpiresAt &&
      challenge.issuedAt <= context.issuedAt &&
      context.issuedAt <= now &&
      now <
        Math.min(authorityExpiresAt, context.expiresAt, challenge.expiresAt) &&
      now < live.sessionExpiresAt &&
      context.expiresAt <= binding.expiresAt &&
      live.verificationAllowed &&
      remainingFailures(live),
  );
  return {
    expiresAt: authorityExpiresAt,
    challenge: { id: challenge.challengeId, state: "pending" },
  };
}

export function loadGuestVerificationWorker(
  config: Configuration,
  adapter: VerificationAdapter,
): VerifyWorker {
  const settings = configuration.parse(config);
  const { companyId, origin, proofKeyGeneration, credentialKeyVersion } =
    settings;
  const credentials = loadGuestCredentials(credentialKeyVersion);
  const proofs = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: proofKeyGeneration,
  });
  const verifiedFlow = proofs.verifiedFlow(credentialKeyVersion);

  type Handoff = ReturnType<typeof verifyHandoff.parse>;
  type Rotation = ReturnType<typeof proofs.issueCodeEntry>;
  type HeldSession = NonNullable<ReturnType<typeof verifiedFlow.prepare>>;
  type Candidate =
    | {
        outcome: "session_created";
        credential: string;
        slot: Slot;
        session: Extract<Finish["result"], { verdict: "equal" }>["session"];
        holder: HeldSession;
      }
    | { outcome: "metered_denial"; rotation: Rotation | undefined };

  return async (
    dispatch: Parameters<VerifyWorker>[0] | undefined,
    exchange,
  ) => {
    const { signal, requireLive } = exchange;
    const custody: {
      input?: Handoff;
      candidate?: Candidate;
      completed?: {
        physical: Transaction;
        receipt: ReturnType<typeof finished.parse>["receipt"];
        locked: Pending;
        target: RecoveryRequest["target"];
        expiresAt: number;
      };
    } = {};
    let called = false;
    let unusable = false;
    let transactionOpen = false;
    let recovery:
      | Readonly<{ request: RecoveryRequest; expiresAt: number }>
      | undefined;

    function discard() {
      unusable = true;
      custody.input = undefined;
      if (custody.candidate?.outcome === "session_created") {
        custody.candidate.holder.discard();
      }
      custody.candidate = undefined;
      custody.completed = undefined;
    }
    signal.addEventListener("abort", discard, { once: true });

    async function verifyOnce() {
      requireEvidence(dispatch);
      const { requestId } = dispatch;
      custody.input = verifyHandoff.parse({
        command: dispatch.command,
        request: dispatch.request,
        code: dispatch.code,
      });
      dispatch = undefined;
      requireLive();
      const { flowId, challengeId } = custody.input.request;
      requireEvidence(custody.input.request.origin === origin);
      const selector = Object.freeze({
        companyId,
        origin,
        flowId,
        challengeId,
      });
      const initial = pending.parse(
        await adapter.readPending(selector, signal),
      );
      const now = requireLive();
      const initialLive = checkPending(initial, settings, selector, now);
      const { binding, current } = initial;
      requireEvidence(
        proofs.verifyCurrent(
          binding,
          current,
          custody.input?.request,
          "verify",
          initialLive,
          now,
        ),
      );
      generation.parse(current.context.generation + 1);

      const claim = Object.freeze({
        ...selector,
        generation: current.context.generation,
        operationId: randomUUID(),
        expiresAt: Math.min(
          binding.expiresAt,
          current.context.expiresAt,
          current.context.challenge.expiresAt,
          initialLive.expiresAt,
        ),
      });
      const correlation = { requestId, origin, flowId };
      const guard = Object.freeze({
        signal,
        requireLive: () => requireLive(claim.expiresAt),
      });
      guard.requireLive();
      const admissionProof = admission.parse(await adapter.admit(claim, guard));
      requireEvidence(same(admissionProof.claim, claim));
      guard.requireLive();

      let commitSubmitted = false;
      transactionOpen = true;
      const rawCommit = await adapter.runLocked(
        claim,
        async (connection, commands) => {
          if (called || !transactionOpen || unusable) {
            discard();
            requireEvidence(false);
          }
          called = true;

          try {
            const physical = transaction.parse(connection);
            requireEvidence(physical.loginRole === settings.loginRole);
            guard.requireLive();
            const row = prepared.parse(await commands.prepare());
            const checkedAt = guard.requireLive();
            requireEvidence(
              same(row.claim, claim) &&
                same(row.transaction, physical) &&
                same(row.pending.binding, binding) &&
                same(row.pending.current, current) &&
                row.checkedAt >= now &&
                row.checkedAt <= checkedAt &&
                row.checkedAt < row.finishBefore &&
                row.finishBefore - row.checkedAt <= comparisonWindow &&
                row.code.companyId === companyId &&
                row.code.invitationId ===
                  current.context.challenge.invitationId &&
                row.code.challengeId === challengeId &&
                row.code.credentialKeyVersion === credentialKeyVersion,
            );
            const locked = row.pending;
            const live = checkPending(locked, settings, selector, checkedAt);
            const expiresAt = Math.min(claim.expiresAt, live.expiresAt);
            const target = Object.freeze({
              command: "verify_code" as const,
              operationId: claim.operationId,
              ...locked.live.scope,
              challengeId,
              loginRole: physical.loginRole,
            });
            requireEvidence(
              custody.input &&
                proofs.verifyCurrent(
                  locked.binding,
                  locked.current,
                  custody.input.request,
                  "verify",
                  live,
                  checkedAt,
                ),
            );
            exchange.pin({
              ...correlation,
              target,
              transaction: physical,
              expiresAt,
            });
            function beforeSubmit() {
              const at = requireLive();
              requireEvidence(!unusable && at < row.finishBefore);
              return at;
            }

            const comparisonAt = beforeSubmit();
            const codeContext = {
              scope: locked.live.scope,
              challengeId,
              expiresAt: locked.live.challenge.expiresAt,
              invitationVerifier: locked.live.challenge.invitationVerifier,
            };
            const verdict = credentials.compareCode(
              custody.input.code,
              codeContext,
              row.code.verifier,
              comparisonAt,
            );
            requireEvidence(verdict !== "rejected");
            beforeSubmit();

            let write: Finish["result"];
            if (verdict === "equal") {
              const sessionExpiresAt = Math.min(
                comparisonAt + bindingWindow,
                locked.live.sessionExpiresAt,
              );
              const { credential, sessionId, verifier } =
                credentials.issueSession(
                  {
                    scope: codeContext.scope,
                    challengeId,
                    expiresAt: sessionExpiresAt,
                  },
                  comparisonAt,
                );
              const session = {
                id: sessionId,
                keyVersion: credentialKeyVersion,
                expiresAt: sessionExpiresAt,
                verifier,
              };
              const slot: Slot = {
                anchor: {
                  companyId,
                  origin,
                  family: binding.family,
                  flowId,
                  keyGeneration: binding.keyGeneration,
                  bindingGeneration: binding.bindingGeneration,
                  startedAt: binding.startedAt,
                  expiresAt: binding.expiresAt,
                },
                source: locked.current.context,
                command: "verify",
                operationId: claim.operationId,
                credentialKeyVersion,
              };
              const holder = verifiedFlow.prepare(
                {
                  binding,
                  current: locked.current,
                  request: custody.input.request,
                  locked: {
                    slot,
                    // This is the independent authority limit on the session.
                    authorityExpiresAt: locked.live.sessionExpiresAt,
                    flowState: "code",
                    invitationState: "redeemed",
                    challengeState: "pending",
                  },
                  session,
                },
                credential,
                comparisonAt,
              );
              requireEvidence(holder);
              custody.candidate = {
                outcome: "session_created",
                credential,
                slot,
                session,
                holder,
              };
              write = { verdict, session, durable: holder.durable };
            } else {
              // T42 events can age out before finish takes its fresh count.
              const rotation =
                locked.live.challengeFailures + 1 < challengeFailureLimit
                  ? proofs.issueCodeEntry(
                      binding,
                      locked.current,
                      locked.live.challenge,
                      live.expiresAt,
                      comparisonAt,
                    )
                  : undefined;
              custody.candidate = { outcome: "metered_denial", rotation };
              write = { verdict, rotation: rotation?.durable.current ?? null };
            }
            custody.input = undefined;
            beforeSubmit();
            let submitted = false;
            const reply = finished.parse(
              await commands.finish(
                {
                  continuationId: row.continuationId,
                  transaction: Object.freeze({ ...physical }),
                  result: structuredClone(write),
                },
                () => {
                  if (submitted) discard();
                  beforeSubmit();
                  submitted = true;
                },
              ),
            );
            requireLive();
            requireEvidence(
              submitted &&
                custody.candidate &&
                same(reply.transaction, physical) &&
                reply.continuationId === row.continuationId &&
                same(reply.receipt.target, target) &&
                reply.receipt.outcome === custody.candidate.outcome,
            );
            custody.completed = {
              physical,
              receipt: reply.receipt,
              locked,
              target,
              expiresAt,
            };
          } catch {
            discard();
            throw new Error("Guest verification unavailable.");
          }
        },
        Object.freeze({
          ...guard,
          beforeCommit() {
            if (commitSubmitted || !custody.completed) discard();
            requireEvidence(transactionOpen && !unusable);
            requireLive();
            commitSubmitted = true;
          },
        }),
      );
      transactionOpen = false;
      requireEvidence(
        !unusable && commitSubmitted && custody.completed && custody.candidate,
      );
      const {
        physical,
        receipt: matchedReceipt,
        locked,
        target,
        expiresAt,
      } = custody.completed;
      if (uncertainCommit.safeParse(rawCommit).success) {
        recovery = Object.freeze({
          request: Object.freeze({ target, original: Object.freeze(physical) }),
          expiresAt,
        });
        return undefined;
      }
      const ack = commit.parse(rawCommit);
      requireEvidence(
        same(ack.claim, claim) && same(ack.transaction, physical),
      );
      requireLive();
      if (custody.candidate.outcome === "metered_denial") {
        requireEvidence(custody.candidate.rotation);
      }

      const observed = committed.parse(
        await adapter.observeCommitted(
          claim,
          Object.freeze({ ...physical }),
          signal,
        ),
      );
      const releasedAt = requireLive();
      requireEvidence(
        custody.candidate &&
          same(observed.claim, claim) &&
          same(observed.transaction, physical) &&
          same(observed.receipt, matchedReceipt),
      );
      let result: VerificationResult;
      if (
        observed.outcome === "session_created" &&
        custody.candidate.outcome === "session_created"
      ) {
        const { state, durable } = observed;
        const { credential, holder, session, slot } = custody.candidate;
        requireEvidence(
          same(state.slot, slot) &&
            same(state.session, session) &&
            same(durable, holder.durable) &&
            session.expiresAt <= state.authorityExpiresAt &&
            state.authorityExpiresAt <= locked.live.sessionExpiresAt,
        );
        const tab = holder.takeTransient(durable, state, releasedAt);
        requireEvidence(
          tab &&
            credentials.verifySession(
              credential,
              {
                scope: locked.live.scope,
                challengeId,
                expiresAt: state.session.expiresAt,
              },
              state.session.verifier,
              releasedAt,
            ),
        );
        result = {
          outcome: observed.outcome,
          sessionId: state.session.id,
          cookie: credential,
          expiresAt: state.session.expiresAt,
          tab,
        };
      } else {
        requireEvidence(
          observed.outcome === "metered_denial" &&
            custody.candidate.outcome === "metered_denial" &&
            custody.candidate.rotation,
        );
        const { state } = observed;
        const { rotation } = custody.candidate;
        checkPending(state, settings, selector, releasedAt);
        requireEvidence(
          same(state.binding, initial.binding) &&
            same(state.current, rotation.durable.current) &&
            state.live.challengeFailures === locked.live.challengeFailures + 1,
        );
        result = {
          outcome: observed.outcome,
          eligible: true,
          codeEntry: {
            tab: rotation.tab,
            expiresAt: Math.min(
              claim.expiresAt,
              state.current.context.expiresAt,
              state.live.authorityExpiresAt,
              releasedAt + custodyWindow,
            ),
          },
        };
      }

      exchange.confirm({
        ...correlation,
        source: ack.source,
        commandTag: ack.commandTag,
        readyStatus: ack.readyStatus,
        target: matchedReceipt.target,
        transaction: physical,
        outcome: result.outcome,
        resultDigest: verificationResultDigest(result),
      });
      return { ...correlation, result };
    }

    try {
      const reply = await verifyOnce();
      if (recovery && adapter.recoverReceipt) {
        const { request, expiresAt } = recovery;
        discard();
        await resolveVerificationReceipt(adapter.recoverReceipt, request, {
          signal,
          requireLive: () => requireLive(expiresAt),
        });
      }
      return reply;
    } catch {
      return undefined;
    } finally {
      transactionOpen = false;
      discard();
      signal.removeEventListener("abort", discard);
    }
  };
}
