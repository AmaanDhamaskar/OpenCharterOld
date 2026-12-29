// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { isDeepStrictEqual as same } from "node:util";
import type { Live } from "../guest-proofs/contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  codeEntryReply,
  custodyWindow,
  observeAbort,
  transaction,
  workerState,
} from "./contracts.ts";
import {
  committed,
  continuationConfiguration,
  continueHandoff,
  entry,
  finished,
  issuance,
  lockedAuthority,
  prepared,
  type ContinuationAdapter,
  type ContinueHandoff,
  type Entry,
  type Issuance,
  type Target,
} from "./continuation-contracts.ts";
import { submission } from "./issuance.ts";

const operationLimit = 5_000;
const submitLimit = 500;
const unavailable = "unavailable" as const;

function requireEvidence(value: unknown): asserts value {
  if (!value) throw new Error("Guest continuation unavailable.");
}

function freezeCurrent(current: Entry["current"]) {
  Object.freeze(current.context.challenge.scope);
  Object.freeze(current.context.challenge);
  Object.freeze(current.context);
  return Object.freeze(current);
}

function freezeEntry(value: Entry) {
  Object.freeze(value.binding);
  freezeCurrent(value.current);
  Object.freeze(value.retained.source);
  Object.freeze(value.retained);
  Object.freeze(value.correlation);
  return Object.freeze(value);
}

/** The worker owns the browser proofs for one authenticated T166 exchange. */
export function loadGuestCodeContinuationWorker(
  config: unknown,
  adapter: ContinuationAdapter,
) {
  const parsed = continuationConfiguration.safeParse(config);
  if (!parsed.success) {
    throw new Error("Invalid guest continuation configuration.");
  }
  const {
    companyId,
    origin,
    invitationKeyVersion,
    proofKeyGeneration,
    servicePrincipalId,
    purpose,
    loginRole,
    effectiveRole,
  } = parsed.data;
  const proofs = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: proofKeyGeneration,
  });

  function checkIssuance(hint: Entry, source: Issuance, sequence: number) {
    const { binding, current, retained, correlation } = hint;
    const { context, ...verifiers } = current;
    const { challenge } = context;
    requireEvidence(
      binding.companyId === companyId &&
        binding.origin === origin &&
        binding.keyGeneration === proofKeyGeneration &&
        binding.flowId === context.flowId &&
        (binding.family === "signer") === (purpose === "sign") &&
        challenge.scope.companyId === companyId &&
        challenge.scope.purpose === purpose &&
        challenge.scope.attemptId === null &&
        challenge.issuedAt < challenge.invitationExpiresAt &&
        challenge.expiresAt <= context.expiresAt &&
        retained.expiresAt ===
          Math.min(
            context.expiresAt,
            challenge.expiresAt,
            challenge.invitationExpiresAt,
          ) &&
        new Set([
          binding.cookieVerifier,
          binding.tabVerifier,
          retained.verifier,
          ...Object.values(verifiers),
        ]).size === 7 &&
        correlation.credentialKeyVersion === invitationKeyVersion &&
        source.servicePrincipalId === servicePrincipalId &&
        same(source.binding, binding) &&
        same(source.challenge, challenge) &&
        same(source.retained, retained) &&
        same(source.correlation, correlation) &&
        source.generation === context.generation &&
        source.generation < 0xffff_ffff &&
        source.lastContinueSequence >= source.generation - 2 &&
        (source.generation !== 2 || source.lastContinueSequence === 0) &&
        sequence > source.lastContinueSequence,
    );
  }

  async function run(
    handoff: ContinueHandoff | undefined,
    caller: AbortSignal,
  ) {
    let tentative: ReturnType<typeof codeEntryReply.parse> | undefined;
    const controller = new AbortController();
    const { signal } = controller;
    let deadline = performance.now() + operationLimit;
    let timeout = setTimeout(discard, operationLimit);
    let submitTimeout: ReturnType<typeof setTimeout> | undefined;
    let expiresAt = Number.MAX_SAFE_INTEGER;

    function discard() {
      handoff = undefined;
      tentative = undefined;
      clearTimeout(timeout);
      clearTimeout(submitTimeout);
      controller.abort();
    }

    caller.addEventListener("abort", discard, { once: true });
    if (caller.aborted) discard();

    function checkTime() {
      requireEvidence(!signal.aborted && performance.now() < deadline);
    }

    function readState() {
      checkTime();
      const state = workerState.parse(adapter.readState());
      requireEvidence(
        state.invitationKeyVersion === invitationKeyVersion &&
          state.proofKeyGeneration === proofKeyGeneration &&
          state.now < state.authorityExpiresAt,
      );
      return state;
    }

    function observe<Value>(work: Promise<Value>) {
      return observeAbort(work, signal);
    }

    try {
      const startedAt = performance.now();
      const start = readState();
      let lastNow = start.now;

      function sampleTime(until = expiresAt) {
        const sampledAt = performance.now();
        const state = readState();
        requireEvidence(
          state.now >= lastNow &&
            state.authorityExpiresAt === start.authorityExpiresAt,
        );
        lastNow = state.now;
        expiresAt = Math.min(
          expiresAt,
          until,
          start.authorityExpiresAt,
          start.now + operationLimit,
        );
        const candidate = sampledAt + (expiresAt - state.now);
        if (candidate < deadline) {
          deadline = candidate;
          clearTimeout(timeout);
          timeout = setTimeout(
            discard,
            Math.ceil(deadline - performance.now()),
          );
        }
        checkTime();
        return state.now;
      }

      requireEvidence(handoff);
      const { sequence } = handoff;
      const selector = Object.freeze({
        companyId,
        origin,
        flowId: handoff.request.flowId,
        proofKeyGeneration,
      });
      sampleTime(start.now + Math.floor(deadline - startedAt));
      const hint = freezeEntry(
        entry.parse(await observe(adapter.readInitialEntry(selector, signal))),
      );
      requireEvidence(hint.binding.flowId === selector.flowId);
      const firstNow = sampleTime(hint.retained.expiresAt);
      const source = issuance.parse(
        await observe(adapter.readCommittedIssuance(selector, signal)),
      );
      checkIssuance(hint, source, sequence);
      const initialLive = {
        expiresAt: hint.retained.expiresAt,
        challenge: {
          id: source.challenge.challengeId,
          state: "pending" as const,
        },
      };

      function authenticate(value: Entry, eligibility: Live, now: number) {
        requireEvidence(
          handoff &&
            proofs.verifyRetainedContinue(
              value.binding,
              value.retained,
              value.current,
              handoff.request,
              eligibility,
              now,
            ),
        );
      }

      authenticate(hint, initialLive, sampleTime());
      const args = Object.freeze({
        ...selector,
        credentialKeyVersion: invitationKeyVersion,
        servicePrincipalId,
        purpose,
        command: "continue" as const,
        challengeId: null,
        authorityExpiresAt: start.authorityExpiresAt,
        operationId: randomUUID(),
        sequence,
        hint,
      });

      let entered = false;
      let requireCommitSubmitted: (() => void) | undefined;
      let confirmedTarget: Target | undefined;

      const result = await observe(
        adapter.runTransition(async (physical, commands) => {
          try {
            requireEvidence(!entered);
            entered = true;
            const connection = Object.freeze(transaction.parse(physical));
            requireEvidence(
              connection.loginRole === loginRole &&
                connection.xid !== source.issuanceTransactionId,
            );
            const beforePrepare = sampleTime();
            const sentAt = performance.now();
            const preparation = await observe(commands.prepare(args, signal));
            const arrivedBy = performance.now();
            const { arrivedAt, row } = prepared.parse(preparation);
            const { proofCheck, checkedAt, eligibleUntil, live } = row;
            const afterPrepare = sampleTime(
              Math.min(eligibleUntil, live.expiresAt),
            );
            const submitBy = arrivedAt + submitLimit;
            const expectedProofCheck = {
              operationId: args.operationId,
              command: args.command,
              sourceOrChallengeId: null,
              sequence,
              transactionId: connection.xid,
              login: connection.loginRole,
              role: effectiveRole,
              backend: connection.backendPid,
              ...selector,
              purpose,
              credentialKeyVersion: invitationKeyVersion,
              servicePrincipalId,
              authorityExpiresAt: args.authorityExpiresAt,
              generation: hint.current.context.generation,
              checkedAt,
              eligibleUntil,
              live,
              correlation: hint.correlation,
            };
            requireEvidence(
              arrivedAt >= sentAt &&
                arrivedAt <= arrivedBy &&
                performance.now() < submitBy &&
                checkedAt >= Math.max(firstNow, beforePrepare) &&
                checkedAt <= afterPrepare &&
                live.expiresAt <=
                  Math.min(
                    hint.current.context.expiresAt,
                    args.authorityExpiresAt,
                  ) &&
                eligibleUntil ===
                  Math.min(live.expiresAt, hint.retained.expiresAt) &&
                same(row.entry, hint) &&
                same(proofCheck, expectedProofCheck),
            );
            submitTimeout = setTimeout(
              discard,
              Math.ceil(submitBy - performance.now()),
            );
            const locked = freezeEntry(row.entry);
            Object.freeze(proofCheck.live.challenge);
            Object.freeze(proofCheck.live);
            Object.freeze(proofCheck.correlation);
            const target = Object.freeze({
              transaction: connection,
              proofCheck: Object.freeze(proofCheck),
            });
            const beforeAuthority = sampleTime();
            const authority = lockedAuthority.parse(
              await observe(commands.checkAuthority(target, signal)),
            );
            const afterAuthority = sampleTime(
              Math.min(
                authority.reviewExpiresAt,
                authority.stageExpiresAt,
                authority.contactExpiresAt,
                authority.sourceExpiresAt,
                authority.releaseExpiresAt,
              ),
            );
            requireEvidence(
              authority.operationId === args.operationId &&
                same(authority.transaction, connection) &&
                same(authority.issuance, source) &&
                authority.checkedAt >= beforeAuthority &&
                authority.checkedAt <= afterAuthority &&
                live.expiresAt ===
                  Math.min(
                    locked.current.context.expiresAt,
                    authority.reviewExpiresAt,
                    args.authorityExpiresAt,
                  ),
            );
            checkIssuance(locked, authority.issuance, sequence);
            authenticate(locked, live, checkedAt);
            authenticate(locked, live, afterAuthority);
            handoff = undefined;

            function rotate() {
              requireEvidence(performance.now() < submitBy);
              const { context } = locked.current;
              const { durable, tab } = proofs.issueCodeEntry(
                locked.binding,
                locked.current,
                context.challenge,
                context.expiresAt,
                checkedAt,
              );
              tentative = {
                tab,
                expiresAt: Math.min(expiresAt, checkedAt + custodyWindow),
              };
              return Object.freeze({ current: freezeCurrent(durable.current) });
            }

            function guarded(check: () => void) {
              const gate = submission(check);
              return {
                requireSubmitted: gate.requireSubmitted,
                beforeSubmit() {
                  try {
                    gate.requireLive();
                  } catch {
                    discard();
                    requireEvidence(false);
                  }
                },
              };
            }

            const durable = rotate();
            const finishGate = guarded(() => {
              sampleTime();
              requireEvidence(performance.now() < submitBy);
              clearTimeout(submitTimeout);
            });
            const finish = finished.parse(
              await observe(
                commands.finish(
                  args,
                  Object.freeze({ ...proofCheck, verified: true as const }),
                  durable,
                  finishGate.beforeSubmit,
                  signal,
                ),
              ),
            );
            sampleTime();
            finishGate.requireSubmitted();
            requireEvidence(
              same(finish.target, target) &&
                same(finish.entry, { ...hint, current: durable.current }),
            );
            confirmedTarget = target;
            const commitGate = guarded(() => {
              sampleTime();
              requireEvidence(tentative);
            });
            requireCommitSubmitted = commitGate.requireSubmitted;
            return Object.freeze({
              target,
              beforeCommit: commitGate.beforeSubmit,
            });
          } catch {
            discard();
            requireEvidence(false);
          }
        }, signal),
      );

      const commit = committed.parse(result);
      requireEvidence(
        requireCommitSubmitted &&
          confirmedTarget &&
          same(commit.target, confirmedTarget) &&
          tentative,
      );
      requireCommitSubmitted();
      const now = sampleTime(tentative.expiresAt);
      const releaseBy = Math.min(
        expiresAt,
        now + Math.floor(deadline - performance.now()),
      );
      requireEvidence(releaseBy > now);
      return codeEntryReply.parse({ expiresAt: releaseBy, tab: tentative.tab });
    } catch {
      return unavailable;
    } finally {
      caller.removeEventListener("abort", discard);
      discard();
    }
  }

  return (input: unknown, signal: AbortSignal) => {
    const request = continueHandoff.safeParse(input);
    if (request.success && request.data.request.origin === origin) {
      return run(request.data, signal);
    }
    return Promise.resolve(unavailable);
  };
}
