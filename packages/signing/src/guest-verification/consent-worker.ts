// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { takeAdmittedConsent } from "../guest-browser/request-admission.ts";
import { readGuestSessionId } from "../guest-credentials.ts";
import type { CommittedDraftConsent } from "../guest-proofs/draft-context.ts";
import type { SessionRequest } from "../guest-proofs/verified-contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  custodyWindow,
  observeAbort,
  transaction,
} from "../guest-redemption/contracts.ts";
import { digestSigningEvent } from "../signing-events.ts";
import {
  consentCommit,
  consentConfiguration,
  finishedConsent,
  preparedConsent,
  type ConsentAdapter,
  type ConsentConfiguration,
  type PreparedConsent,
} from "./consent-contracts.ts";
import { readConsentAuthorization } from "./consent-review.ts";
import {
  privacyHeaders,
  unavailable,
  watchRequest,
  type Options,
} from "./response.ts";

type CheckedConsent = NonNullable<ReturnType<typeof readConsentAuthorization>>;
type StandardConsent = Readonly<{
  consent: CommittedDraftConsent;
  disclosure: CheckedConsent["disclosure"];
  locked: PreparedConsent["locked"];
}>;

type PrivateConsentReply = Readonly<{
  handoff: object;
  target: Readonly<{ flowId: string; sessionId: string }>;
  requestId: string;
  responseExpiresAt: number;
  signal: AbortSignal;
  requireLive: () => number;
}>;
type ContinueConsent = (reply: PrivateConsentReply) => void | Promise<void>;

const continuations = new WeakMap<
  object,
  StandardConsent & PrivateConsentReply & { committedAt: number }
>();

/** Spend the private T235 handoff once, even if the next command is denied. */
export function takeStandardConsentHandoff(input: unknown) {
  if (input === null || typeof input !== "object") return undefined;
  const original = continuations.get(input);
  continuations.delete(input);
  return original;
}

function requireEvidence(condition: unknown): asserts condition {
  if (!condition) throw new Error("Guest consent unavailable.");
}

function checkFinish(
  input: unknown,
  prepared: PreparedConsent,
  now: number,
  deadline: number,
) {
  const result = finishedConsent.parse(input);
  const { proofCheck, review, journal, signer } = prepared;
  const { occurredAt, evidenceId } = result;
  const time = Date.parse(occurredAt);
  // Rebuild the canonical T10 event from the original checkpoint and reply.
  const count = journal.count + 1;
  const { companyId, envelopeId } = journal;
  const head = digestSigningEvent({
    version: 1,
    companyId,
    envelopeId,
    reviewRevisionId: review.reviewRevisionId,
    sequence: count,
    occurredAt,
    type: "consented",
    principalKind: "recipient",
    principalId: signer.assignmentId,
    sourceCommitment: review.commitment,
    evidenceId,
    previousDigest: journal.head,
  });
  requireEvidence(
    result.operationId === proofCheck.operationId &&
      result.receiptId !== evidenceId &&
      time >= Date.parse(proofCheck.checkedAt) &&
      time <= now &&
      time < deadline &&
      head &&
      head !== journal.head &&
      same(result.journal, { companyId, envelopeId, count, head }),
  );
  return result;
}

/** Consume one admitted T230 acceptance on its original T234 exchange. */
export function loadGuestConsentWorker(
  config: ConsentConfiguration,
  adapter: ConsentAdapter,
) {
  const { loginRole, executionRole, ...settings } =
    consentConfiguration.parse(config);
  const { companyId, origin, servicePrincipalId, workloadExpiresAt } = settings;
  const proofs = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: settings.proofKeyGeneration,
  }).verifiedFlow(settings.credentialKeyVersion);

  async function complete(
    request: Readonly<SessionRequest> | undefined,
    version: number,
    accepted: true,
    options: Options,
    continueConsent?: ContinueConsent,
  ) {
    const { trustedNow, requestExpiresAt, signal } = options;
    const watch = watchRequest(trustedNow, requestExpiresAt, signal);
    const custody: {
      completed?: {
        physical: ReturnType<typeof transaction.parse>;
        result: ReturnType<typeof finishedConsent.parse>;
        standard?: StandardConsent;
      };
    } = {};
    let unusable = false;
    function discard() {
      unusable = true;
      request = undefined;
      delete custody.completed;
    }
    watch.signal.addEventListener("abort", discard, { once: true });

    try {
      const startedAt = watch.requireLive();
      requireEvidence(request && version === 1 && accepted === true);
      const { flowId } = request;
      const sessionId = readGuestSessionId(request.cookie);
      requireEvidence(sessionId && request.origin === origin);
      const operationId = randomUUID();
      const selector = Object.freeze({
        ...settings,
        flowId,
        sessionId,
        operationId,
        requestExpiresAt: Math.min(requestExpiresAt, startedAt + custodyWindow),
        selection: Object.freeze({
          command: "consent" as const,
          version,
          accepted,
        }),
      });

      let deadline = Math.min(workloadExpiresAt, selector.requestExpiresAt);
      function live() {
        requireEvidence(!unusable);
        return watch.requireLive(deadline);
      }

      let used = false;
      let commitSubmitted = false;
      live();
      const rawCommit = await observeAbort(
        adapter.runLocked(
          selector,
          async (connection, commands) => {
            try {
              requireEvidence(!used);
              used = true;
              live();
              const physical = Object.freeze(transaction.parse(connection));
              requireEvidence(physical.loginRole === loginRole);
              const prepared = preparedConsent.parse(await commands.prepare());
              const { access, locked, proofCheck } = prepared;
              const { slot, session, authorityExpiresAt } = locked.state;
              const { scope } = slot.source.challenge;
              const checkedAt = Date.parse(access.checkedAt);
              requireEvidence(
                locked.checkedAt >= startedAt &&
                  checkedAt >= locked.checkedAt &&
                  checkedAt <= live() &&
                  proofCheck.checkedAt === access.checkedAt &&
                  proofCheck.operationId === operationId &&
                  slot.operationId !== operationId &&
                  proofCheck.companyId === companyId &&
                  proofCheck.flowId === flowId &&
                  proofCheck.sessionId === sessionId &&
                  proofCheck.principal === servicePrincipalId &&
                  proofCheck.backendPid === physical.backendPid &&
                  proofCheck.xid === physical.xid &&
                  proofCheck.loginRole === loginRole &&
                  proofCheck.executionRole === executionRole &&
                  proofCheck.workloadExpiresAt === workloadExpiresAt &&
                  proofCheck.requestExpiresAt === selector.requestExpiresAt &&
                  slot.anchor.flowId === flowId &&
                  session.id === sessionId &&
                  scope.companyId === companyId &&
                  scope.purpose === "sign" &&
                  scope.attemptId === null &&
                  authorityExpiresAt <= workloadExpiresAt &&
                  same(scope, access.scope),
              );

              const receiptDeadline = Math.min(
                deadline,
                authorityExpiresAt,
                session.expiresAt,
              );
              deadline = Math.min(
                receiptDeadline,
                Date.parse(access.expiresAt),
              );
              live();
              const authorization = await commands.readAuthorization(
                Object.freeze({
                  companyId,
                  envelopeId: scope.envelopeId,
                  reviewRevisionId: scope.reviewRevisionId,
                }),
              );
              live();
              const checked = readConsentAuthorization(authorization, prepared);
              requireEvidence(
                checked &&
                  proofs.notice.verify(
                    prepared.receipt,
                    checked.current,
                    request,
                    { command: "consent" },
                    live(),
                    watch.signal,
                  ),
              );
              request = undefined;

              let finishSubmitted = false;
              live();
              const finished = await commands.finish(
                Object.freeze(checked.verdict),
                () => {
                  if (finishSubmitted) discard();
                  live();
                  finishSubmitted = true;
                },
              );
              const now = live();
              requireEvidence(finishSubmitted);
              const result = checkFinish(finished, prepared, now, deadline);
              const { review, signer, selection } = checked.verdict;
              const standard: StandardConsent | undefined =
                continueConsent && review.mode === "standard"
                  ? {
                      consent: {
                        companyId,
                        envelopeId: scope.envelopeId,
                        reviewRevisionId: scope.reviewRevisionId,
                        reviewRevisionNumber: review.reviewRevisionNumber,
                        mode: review.mode,
                        purpose: "signing",
                        reviewCommitment: review.commitment,
                        reviewExpiresAt: review.expiresAt,
                        ...signer,
                        flowId,
                        sessionId,
                        disclosureOperationId: checked.disclosure.operationId,
                        operationId,
                        receiptId: result.receiptId,
                        accepted: selection.accepted,
                        consentVersion: selection.version,
                        assignedDocuments: selection.documents,
                        evidenceId: result.evidenceId,
                        eventSequence: result.journal.count,
                        eventDigest: result.journal.head,
                        occurredAt: result.occurredAt,
                        deadline: receiptDeadline,
                        servicePrincipalId,
                        transaction: physical,
                      },
                      disclosure: checked.disclosure,
                      locked,
                    }
                  : undefined;
              custody.completed = { physical, result, standard };
            } catch {
              discard();
              throw new Error("Guest consent unavailable.");
            }
          },
          Object.freeze({
            signal: watch.signal,
            requireLive: live,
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
      requireEvidence(custody.completed && commitSubmitted);
      const ack = consentCommit.parse(rawCommit);
      const { physical, result, standard } = custody.completed;
      requireEvidence(
        same(ack.selector, selector) &&
          same(ack.transaction, physical) &&
          same(ack.result, result),
      );
      const committedAt = live();
      if (continueConsent && standard) {
        const handoff = Object.freeze({});
        const reply = Object.freeze({
          handoff,
          target: Object.freeze({ flowId, sessionId }),
          requestId: randomUUID(),
          responseExpiresAt: deadline,
          signal: watch.signal,
          requireLive: live,
        });
        continuations.set(handoff, { ...standard, ...reply, committedAt });
        try {
          await observeAbort(
            Promise.resolve(continueConsent(reply)),
            watch.signal,
          );
        } catch {
          // A continuation failure does not undo the acknowledged consent.
        } finally {
          continuations.delete(handoff);
        }
        live();
      }
      return new Response('{"status":"recorded"}', {
        status: 200,
        headers: privacyHeaders,
      });
    } catch {
      return unavailable();
    } finally {
      discard();
      watch.signal.removeEventListener("abort", discard);
      watch.dispose();
    }
  }

  return (
    input: unknown,
    options: Options,
    continueConsent?: ContinueConsent,
  ) =>
    takeAdmittedConsent(input)
      ? complete(
          input.request,
          input.version,
          input.accepted,
          options,
          continueConsent,
        )
      : Promise.resolve(unavailable());
}
