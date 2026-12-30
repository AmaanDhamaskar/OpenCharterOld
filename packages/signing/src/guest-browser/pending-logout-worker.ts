// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import type { Live, ProofRequest } from "../guest-proofs/contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  observeAbort,
  pendingStart,
  transaction,
} from "../guest-redemption/contracts.ts";
import {
  finishedLogout,
  logoutConfiguration,
  type LogoutConfiguration,
} from "../guest-verification/logout-contracts.ts";
import { flowId as requestIdSchema } from "./contracts.ts";
import {
  codeLogoutEntry,
  pendingLogoutCommit,
  pendingLogoutHandoff,
  preparedCodeLogout,
  preparedStartLogout,
  type PendingLogoutAdapter,
  type PendingLogoutSelector,
  type PendingLogoutWorker,
} from "./pending-logout-contracts.ts";

function requireEvidence(value: unknown): asserts value {
  if (!value) throw new Error("Guest logout unavailable.");
}

/** Own one pending logout and use the matching T215 SQL pair. */
export function loadPendingGuestLogoutWorker(
  config: LogoutConfiguration,
  adapter: PendingLogoutAdapter,
): PendingLogoutWorker {
  const {
    companyId,
    origin,
    proofKeyGeneration,
    credentialKeyVersion,
    servicePrincipalId,
    purpose,
    authorityExpiresAt,
    loginRole,
    executionRole,
  } = logoutConfiguration.parse(config);
  const family = purpose === "sign" ? "signer" : "viewer";
  const proofs = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: proofKeyGeneration,
  });

  return async (
    dispatch: Parameters<PendingLogoutWorker>[0] | undefined,
    exchange,
  ) => {
    const { signal, requireLive } = exchange;
    let request: ProofRequest | undefined;
    let open = true;
    let entered = false;
    let commitSubmitted = false;
    let usable = true;
    let deadline = authorityExpiresAt;
    const custody: { physical?: ReturnType<typeof transaction.parse> } = {};
    function discard() {
      usable = false;
      request = undefined;
      custody.physical = undefined;
    }
    signal.addEventListener("abort", discard, { once: true });

    function live() {
      requireEvidence(open && usable && !signal.aborted);
      const now = requireLive(deadline);
      requireEvidence(now < deadline);
      return now;
    }

    function observe<Value>(work: Promise<Value>) {
      return observeAbort(work, signal);
    }

    function authenticate(
      { binding, current }:
        | ReturnType<typeof pendingStart.parse>
        | ReturnType<typeof codeLogoutEntry.parse>,
      eligibility: Live,
      now: number,
    ) {
      requireEvidence(
        request &&
          binding.family === family &&
          proofs.verifyCurrent(
            binding,
            current,
            request,
            "logout",
            eligibility,
            now,
          ),
      );
    }

    try {
      requireEvidence(dispatch);
      const requestId = requestIdSchema.parse(dispatch.requestId);
      const { command } = dispatch;
      request = pendingLogoutHandoff.parse({
        command,
        request: dispatch.request,
      }).request;
      dispatch = undefined;
      const { flowId, challengeId } = request;
      requireEvidence(request.origin === origin);
      const lookup = Object.freeze({
        companyId,
        origin,
        flowId,
        proofKeyGeneration,
      });
      const operationId = randomUUID();
      const selection =
        challengeId === null
          ? { stage: "redeem" as const, challengeId }
          : { stage: "code" as const, challengeId };
      const selector: PendingLogoutSelector = Object.freeze({
        ...lookup,
        command,
        operationId,
        authorityExpiresAt,
        servicePrincipalId,
        ...(selection.stage === "redeem"
          ? { ...selection, family }
          : { ...selection, purpose, credentialKeyVersion, sequence: null }),
      });
      const pin = {
        requestId,
        origin,
        flowId,
        selection,
        operationId,
        companyId,
      };
      live();

      const parser =
        selector.stage === "redeem" ? pendingStart : codeLogoutEntry;
      const hint = parser.parse(
        await observe(
          selector.stage === "redeem"
            ? adapter.readStart(lookup, signal)
            : adapter.readCode(lookup, signal),
        ),
      );
      const { context } = hint.current;
      if ("correlation" in hint && context.stage === "code") {
        requireEvidence(
          context.challenge.scope.purpose === purpose &&
            context.challenge.scope.attemptId === null &&
            hint.correlation.credentialKeyVersion === credentialKeyVersion &&
            operationId !== hint.correlation.operationId,
        );
      }
      deadline = Math.min(deadline, context.expiresAt);
      // Screen the presented proofs before acquiring the live authority locks.
      authenticate(
        hint,
        {
          expiresAt: deadline,
          challenge:
            challengeId === null ? null : { id: challengeId, state: "pending" },
        },
        live(),
      );

      const rawCommit = await observe(
        adapter.runLocked(
          selector,
          async (connection, commands) => {
            try {
              requireEvidence(!entered);
              entered = true;
              const physical = Object.freeze(transaction.parse(connection));
              requireEvidence(physical.loginRole === loginRole);
              const beforePrepare = live();
              const raw = await observe(commands.prepare(parser.parse(hint)));
              const afterPrepare = live();
              const row =
                selector.stage === "redeem"
                  ? preparedStartLogout.parse(raw)
                  : preparedCodeLogout.parse(raw);
              const { checkedAt, eligibleUntil, proofCheck, entry } = row;
              requireEvidence(
                same(entry, hint) &&
                  checkedAt >= beforePrepare &&
                  checkedAt <= afterPrepare &&
                  eligibleUntil <= deadline &&
                  proofCheck.operationId === operationId &&
                  proofCheck.sourceOrChallengeId === challengeId &&
                  proofCheck.transactionId === physical.xid &&
                  proofCheck.backend === physical.backendPid &&
                  proofCheck.login === loginRole &&
                  proofCheck.role === executionRole &&
                  proofCheck.checkedAt === checkedAt &&
                  proofCheck.eligibleUntil === eligibleUntil,
              );

              let eligibility: Live = {
                expiresAt: eligibleUntil,
                challenge: null,
              };
              if ("live" in row) {
                requireEvidence(
                  selector.stage === "code" &&
                    row.proofCheck.companyId === companyId &&
                    row.proofCheck.origin === origin &&
                    row.proofCheck.flowId === flowId &&
                    row.proofCheck.purpose === purpose &&
                    row.proofCheck.servicePrincipalId === servicePrincipalId &&
                    row.proofCheck.proofKeyGeneration === proofKeyGeneration &&
                    row.proofCheck.credentialKeyVersion ===
                      credentialKeyVersion &&
                    row.proofCheck.authorityExpiresAt === authorityExpiresAt &&
                    row.proofCheck.generation ===
                      row.entry.current.context.generation &&
                    same(row.proofCheck.correlation, row.entry.correlation) &&
                    same(row.proofCheck.live, row.live) &&
                    row.live.expiresAt === eligibleUntil,
                );
                eligibility = row.live;
              } else {
                requireEvidence(eligibleUntil === deadline);
              }
              deadline = eligibleUntil;
              authenticate(entry, eligibility, checkedAt);
              authenticate(entry, eligibility, live());
              request = undefined;

              exchange.pin({
                ...pin,
                transaction: physical,
                expiresAt: deadline,
              });
              let submitted = false;
              function beforeSubmit() {
                if (submitted) discard();
                live();
                submitted = true;
              }
              live();
              finishedLogout.parse(
                await observe(
                  commands.finish(
                    Object.freeze({ ...proofCheck, verified: true }),
                    beforeSubmit,
                  ),
                ),
              );
              live();
              requireEvidence(submitted);
              custody.physical = physical;
            } catch {
              discard();
              throw new Error("Guest logout unavailable.");
            }
          },
          Object.freeze({
            signal,
            requireLive: live,
            beforeCommit() {
              if (commitSubmitted || !custody.physical) discard();
              live();
              commitSubmitted = true;
            },
          }),
        ),
      );
      live();
      requireEvidence(custody.physical && commitSubmitted);
      const ack = pendingLogoutCommit.parse(rawCommit);
      requireEvidence(
        same(ack.selector, selector) && same(ack.transaction, custody.physical),
      );

      const reply = {
        ...pin,
        transaction: custody.physical,
        status: "revoked",
      } as const;
      exchange.confirm({
        reply,
        source: ack.source,
        commandTag: ack.commandTag,
        readyStatus: ack.readyStatus,
      });
      return reply;
    } catch {
      return undefined;
    } finally {
      open = false;
      discard();
      signal.removeEventListener("abort", discard);
    }
  };
}
