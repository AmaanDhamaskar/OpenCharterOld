// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { takeAdmittedOpenNotice } from "../guest-browser/request-admission.ts";
import { readGuestSessionId } from "../guest-credentials.ts";
import type { SessionRequest } from "../guest-proofs/verified-contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  custodyWindow,
  observeAbort,
  transaction,
} from "../guest-redemption/contracts.ts";
import {
  committedNotice,
  finishedNotice,
  noticeCommit,
  noticeConfiguration,
  preparedNotice,
  type NoticeAdapter,
  type NoticeConfiguration,
  type PreparedNotice,
} from "./notice-contracts.ts";
import { readNoticeReview } from "./notice-review.ts";
import {
  privacyHeaders,
  unavailable,
  watchRequest,
  type Options,
} from "./response.ts";

function requireEvidence(condition: unknown): asserts condition {
  if (!condition) throw new Error("Guest notice unavailable.");
}

/** Complete one admitted T192 exchange using the original T224 transaction. */
export function loadGuestNoticeWorker(
  config: NoticeConfiguration,
  adapter: NoticeAdapter,
) {
  const { loginRole, executionRole, ...settings } =
    noticeConfiguration.parse(config);
  const { companyId, origin, purpose, servicePrincipalId, workloadExpiresAt } =
    settings;
  const proofs = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: settings.proofKeyGeneration,
  }).verifiedFlow(settings.credentialKeyVersion);

  async function complete(
    request: Readonly<SessionRequest> | undefined,
    options: Options,
  ) {
    const { trustedNow, requestExpiresAt, signal } = options;
    const watch = watchRequest(trustedNow, requestExpiresAt, signal);
    const custody: {
      held?: ReturnType<typeof proofs.notice.prepare>;
      completed?: {
        prepared: PreparedNotice;
        physical: ReturnType<typeof transaction.parse>;
      };
    } = {};
    let unusable = false;
    function discard() {
      unusable = true;
      request = undefined;
      custody.held?.discard();
      delete custody.held;
      delete custody.completed;
    }
    watch.signal.addEventListener("abort", discard, { once: true });

    try {
      const startedAt = watch.requireLive();
      requireEvidence(request);
      const { flowId } = request;
      const sessionId = readGuestSessionId(request.cookie);
      requireEvidence(sessionId && request.origin === origin);
      const responseExpiresAt = Math.min(
        requestExpiresAt,
        startedAt + custodyWindow,
      );
      const operationId = randomUUID();
      const selector = Object.freeze({
        ...settings,
        flowId,
        sessionId,
        operationId,
        responseExpiresAt,
      });
      let deadline = Math.min(workloadExpiresAt, responseExpiresAt);
      function live() {
        requireEvidence(!unusable);
        return watch.requireLive(deadline);
      }
      const guard = { signal: watch.signal, requireLive: live };
      let used = false;
      let commitSubmitted = false;
      live();
      const commit = await observeAbort(
        adapter.runLocked(
          selector,
          async (connection, commands) => {
            try {
              requireEvidence(!used);
              used = true;
              live();
              const physical = Object.freeze(transaction.parse(connection));
              requireEvidence(physical.loginRole === loginRole);
              const prepared = preparedNotice.parse(await commands.prepare());
              const { proofCheck, noticeScope, checkedAt, state, durable } =
                prepared;
              const { slot, session, authorityExpiresAt } = state;
              const { scope } = slot.source.challenge;
              const databaseNow = Date.parse(proofCheck.checkedAt);
              requireEvidence(
                checkedAt >= startedAt &&
                  databaseNow >= checkedAt &&
                  databaseNow <= live() &&
                  proofCheck.operationId === operationId &&
                  slot.operationId !== operationId &&
                  proofCheck.companyId === companyId &&
                  proofCheck.flowId === flowId &&
                  proofCheck.sessionId === sessionId &&
                  proofCheck.backendPid === physical.backendPid &&
                  proofCheck.xid === physical.xid &&
                  proofCheck.loginRole === loginRole &&
                  proofCheck.executionRole === executionRole &&
                  proofCheck.principal === servicePrincipalId &&
                  proofCheck.workloadExpiresAt === workloadExpiresAt &&
                  proofCheck.responseExpiresAt === responseExpiresAt &&
                  slot.anchor.flowId === flowId &&
                  scope.companyId === companyId &&
                  scope.purpose === purpose &&
                  scope.attemptId === null &&
                  session.id === sessionId &&
                  authorityExpiresAt <= workloadExpiresAt,
              );
              deadline = Math.min(
                deadline,
                authorityExpiresAt,
                session.expiresAt,
                Date.parse(noticeScope.expiresAt),
              );
              requireEvidence(
                proofs.verify(durable, state, request, "open-notice", live()),
              );

              const review = await commands.readReview(
                Object.freeze({
                  companyId,
                  envelopeId: scope.envelopeId,
                  reviewRevisionId: scope.reviewRevisionId,
                }),
              );
              live();
              const checked = readNoticeReview(
                review,
                { checkedAt, state, durable },
                proofCheck.checkedAt,
                noticeScope,
              );
              requireEvidence(checked);
              const { reviewed, stage, journal, current } = checked;
              const held = proofs.notice.prepare(
                request,
                current,
                operationId,
                live(),
                responseExpiresAt,
                watch.signal,
              );
              request = undefined;
              requireEvidence(held);
              custody.held = held;

              let finishSubmitted = false;
              live();
              const finished = await commands.finish(
                Object.freeze({
                  ...proofCheck,
                  verified: true,
                  review: reviewed,
                  progress: {
                    scope: reviewed,
                    journal,
                    stage,
                    eligible: true as const,
                  },
                  verifiers: held.verifiers,
                }),
                () => {
                  if (finishSubmitted) discard();
                  live();
                  finishSubmitted = true;
                },
              );
              live();
              requireEvidence(finishSubmitted);
              finishedNotice.parse(finished);
              custody.completed = { prepared, physical };
            } catch {
              discard();
              throw new Error("Guest notice unavailable.");
            }
          },
          Object.freeze({
            ...guard,
            beforeCommit() {
              if (commitSubmitted || !custody.completed) discard();
              live();
              commitSubmitted = true;
            },
          }),
        ),
        watch.signal,
      );
      live();
      requireEvidence(custody.completed && commitSubmitted && custody.held);
      const { prepared, physical } = custody.completed;
      const ack = noticeCommit.parse(commit);
      requireEvidence(
        same(ack.selector, selector) && same(ack.transaction, physical),
      );

      const rawCommitted = await observeAbort(
        adapter.readCommitted(selector, physical, Object.freeze(guard)),
        watch.signal,
      );
      live();
      const { held } = custody;
      requireEvidence(held);
      const fresh = committedNotice.parse(rawCommitted);
      const { recordedAt, ...audit } = fresh.audit;
      const { attemptId, documents, ...auditScope } = prepared.noticeScope;
      requireEvidence(
        attemptId === null &&
          documents.length === held.verifiers.documents.length &&
          same(audit, {
            ...auditScope,
            companyId,
            operationId,
            flowId,
            sessionId,
            servicePrincipalId,
            transaction: physical,
            executionRole,
            workloadExpiresAt,
            authorityExpiresAt: prepared.state.authorityExpiresAt,
            sessionExpiresAt: prepared.state.session.expiresAt,
            responseExpiresAt,
            checkedAt: prepared.proofCheck.checkedAt,
            verifiers: held.verifiers,
          }) &&
          recordedAt >= audit.checkedAt &&
          recordedAt < audit.expiresAt &&
          Date.parse(recordedAt) < deadline &&
          fresh.checkedAt >= recordedAt &&
          fresh.locked.checkedAt >= Date.parse(recordedAt) &&
          same(fresh.locked.state, prepared.state) &&
          same(fresh.locked.durable, prepared.durable),
      );

      const checked = readNoticeReview(
        fresh.review,
        fresh.locked,
        fresh.checkedAt,
        prepared.noticeScope,
      );
      requireEvidence(checked);
      const presentation = held.takeTransient(
        { operationId, verifiers: audit.verifiers },
        checked.current,
        live(),
      );
      requireEvidence(presentation);
      const body = JSON.stringify(presentation);
      live();
      return new Response(body, { status: 200, headers: privacyHeaders });
    } catch {
      return unavailable();
    } finally {
      discard();
      watch.signal.removeEventListener("abort", discard);
      watch.dispose();
    }
  }

  return (input: unknown, options: Options) =>
    takeAdmittedOpenNotice(input)
      ? complete(input.request, options)
      : Promise.resolve(unavailable());
}
