// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { flowId as requestIdSchema } from "../guest-browser/contracts.ts";
import { readGuestSessionId } from "../guest-credentials.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { transaction } from "../guest-redemption/contracts.ts";
import {
  finishedLogout,
  logoutCommit,
  logoutConfiguration,
  logoutHandoff,
  preparedLogout,
  type LogoutAdapter,
  type LogoutConfiguration,
  type LogoutOperation,
  type LogoutWorker,
} from "./logout-contracts.ts";

function requireEvidence(condition: unknown): asserts condition {
  if (!condition) throw new Error("Guest logout unavailable.");
}

export function loadGuestLogoutWorker(
  config: LogoutConfiguration,
  adapter: LogoutAdapter,
): LogoutWorker {
  const { loginRole, executionRole, ...settings } =
    logoutConfiguration.parse(config);
  const { companyId, origin, purpose } = settings;
  const proofs = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: settings.proofKeyGeneration,
  }).verifiedFlow(settings.credentialKeyVersion);

  return async (
    dispatch: Parameters<LogoutWorker>[0] | undefined,
    exchange,
  ) => {
    const { signal, requireLive } = exchange;
    let request: ReturnType<typeof logoutHandoff.parse>["request"] | undefined;
    let unusable = false;
    let open = true;
    let used = false;
    let commitSubmitted = false;
    const custody: { completed?: LogoutOperation } = {};
    function discard() {
      unusable = true;
      request = undefined;
      custody.completed = undefined;
    }
    signal.addEventListener("abort", discard, { once: true });

    try {
      requireEvidence(dispatch);
      const requestId = requestIdSchema.parse(dispatch.requestId);
      const { command } = dispatch;
      request = logoutHandoff.parse({
        command,
        request: dispatch.request,
      }).request;
      dispatch = undefined;
      const { flowId } = request;
      const sessionId = readGuestSessionId(request.cookie);
      requireEvidence(sessionId && request.origin === origin);
      const selector = Object.freeze({
        ...settings,
        command,
        flowId,
        sessionId,
        operationId: randomUUID(),
      });
      const correlation = { requestId, origin, flowId };
      let deadline = settings.authorityExpiresAt;
      function live() {
        requireEvidence(open && !unusable && !signal.aborted);
        const now = requireLive(deadline);
        requireEvidence(now < deadline);
        return now;
      }
      const startedAt = live();
      const rawCommit = await adapter.runLocked(
        selector,
        async (connection, commands) => {
          try {
            requireEvidence(!used);
            used = true;
            live();
            const physical = Object.freeze(transaction.parse(connection));
            requireEvidence(physical.loginRole === loginRole);
            const { checkedAt, state, durable, proofCheck } =
              preparedLogout.parse(await commands.prepare());
            const { slot, session, authorityExpiresAt } = state;
            const { scope, challengeId } = slot.source.challenge;
            const now = live();
            requireEvidence(
              checkedAt >= startedAt &&
                checkedAt <= now &&
                proofCheck.checkedAt === checkedAt &&
                proofCheck.operationId === selector.operationId &&
                proofCheck.operationId !== slot.operationId &&
                proofCheck.backendPid === physical.backendPid &&
                proofCheck.xid === physical.xid &&
                proofCheck.loginRole === loginRole &&
                proofCheck.executionRole === executionRole &&
                slot.anchor.flowId === flowId &&
                scope.companyId === companyId &&
                scope.purpose === purpose &&
                scope.attemptId === null &&
                session.id === sessionId &&
                authorityExpiresAt <= settings.authorityExpiresAt,
            );
            deadline = Math.min(authorityExpiresAt, session.expiresAt);
            const target = Object.freeze({
              command,
              operationId: selector.operationId,
              companyId,
              sessionId,
              challengeId,
              envelopeId: scope.envelopeId,
              reviewRevisionId: scope.reviewRevisionId,
              assignmentId: scope.assignmentId,
              purpose,
            });

            // T189 authenticates the T13 cookie and both presented proofs against
            // the locked projection. Only the exact T207 verdict leaves custody.
            requireEvidence(
              proofs.verify(durable, state, request, "logout", now),
            );
            request = undefined;
            exchange.pin({
              ...correlation,
              target,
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
              await commands.finish(
                Object.freeze({ ...proofCheck, verified: true }),
                beforeSubmit,
              ),
            );
            live();
            requireEvidence(submitted);
            custody.completed = { target, transaction: physical };
          } catch {
            discard();
            throw new Error("Guest logout unavailable.");
          }
        },
        Object.freeze({
          signal,
          requireLive: live,
          beforeCommit() {
            if (commitSubmitted || !custody.completed) discard();
            live();
            commitSubmitted = true;
          },
        }),
      );
      live();
      requireEvidence(custody.completed && commitSubmitted);
      const ack = logoutCommit.parse(rawCommit);
      const { target, transaction: physical } = custody.completed;
      requireEvidence(
        same(ack.selector, selector) && same(ack.transaction, physical),
      );
      const reply = {
        ...correlation,
        target,
        transaction: physical,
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
