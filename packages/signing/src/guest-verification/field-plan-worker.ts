// SPDX-License-Identifier: AGPL-3.0-or-later

import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { custodyWindow } from "../guest-redemption/contracts.ts";
import type {
  ConsentAdapter,
  ConsentConfiguration,
} from "./consent-contracts.ts";
import { loadGuestConsentWorker } from "./consent-worker.ts";
import {
  issuanceConfiguration,
  type DraftIssuanceAdapter,
} from "./field-plan-contracts.ts";
import {
  loadFieldPlanIssuance,
  requireFieldPlan,
} from "./field-plan-issuance.ts";
import {
  sendFieldPlanReply,
  type FieldPlanWriter,
} from "./field-plan-response.ts";
import {
  privacyHeaders,
  unavailable,
  watchRequest,
  type Options,
} from "./response.ts";

/** Private same-origin broker entry points for consent and the assigned plan. */
export function loadGuestFieldPlanWorker(
  config: ConsentConfiguration,
  issuanceExecutionRole: string,
  consentAdapter: ConsentAdapter,
  issuanceAdapter: DraftIssuanceAdapter,
) {
  const { companyId, origin, credentialKeyVersion, proofKeyGeneration } =
    config;
  const recordConsent = loadGuestConsentWorker(config, consentAdapter);
  const { draft } = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: proofKeyGeneration,
  }).verifiedFlow(credentialKeyVersion);
  const issuer = loadFieldPlanIssuance(
    issuanceConfiguration.parse({
      ...config,
      executionRole: issuanceExecutionRole,
    }),
    issuanceAdapter,
  );

  // A response is returned only if the proof writer has not been invoked.
  async function acceptConsent(
    input: unknown,
    options: Options,
    write: FieldPlanWriter,
  ) {
    const { trustedNow, requestExpiresAt, signal } = options;
    const watch = watchRequest(trustedNow, requestExpiresAt, signal);
    let staged: Awaited<ReturnType<typeof issuer.issue>> | undefined;
    let acknowledged = false;
    try {
      watch.requireLive();
      const response = await recordConsent(
        input,
        { ...options, signal: watch.signal },
        async (original) => {
          acknowledged = true;
          const deadline = original.responseExpiresAt;
          const issuanceWatch = watchRequest(
            trustedNow,
            deadline,
            original.signal,
          );
          try {
            const scope = issuer.select(original.target, deadline);
            original.requireLive();
            const prior = await issuer.read(scope, issuanceWatch);
            requireFieldPlan(prior.snapshot.active === null);
            const delivery = await issuer.issue(
              scope,
              prior,
              original.requestId,
              issuanceWatch,
              trustedNow,
              (frame) =>
                draft.preparePlan(
                  original.handoff,
                  prior.snapshot.context,
                  frame,
                ),
            );
            try {
              original.requireLive();
              staged = delivery;
            } catch {
              delivery.retire();
            }
          } finally {
            issuanceWatch.dispose();
          }
        },
      );
      watch.requireLive();
      if (
        response.status === 200 &&
        staged &&
        (await sendFieldPlanReply(
          { status: "recorded", fieldPlanProof: staged.proof },
          staged,
          watch,
          write,
        ))
      ) {
        return;
      }
      watch.requireLive();
      return acknowledged
        ? new Response('{"status":"recorded"}', {
            status: 200,
            headers: privacyHeaders,
          })
        : response;
    } catch {
      return unavailable();
    } finally {
      staged?.retire();
      watch.dispose();
    }
  }

  async function fieldPlan(
    input: unknown,
    options: Options,
    write: FieldPlanWriter,
  ) {
    const claimed = draft.claimFieldPlan(input);
    if (!claimed) return unavailable();
    const { trustedNow, requestExpiresAt, signal } = options;
    const watch = watchRequest(trustedNow, requestExpiresAt, signal);
    let staged: Awaited<ReturnType<typeof issuer.issue>> | undefined;
    try {
      const startedAt = watch.requireLive();
      requireFieldPlan(claimed.origin === origin);
      const deadline = Math.min(requestExpiresAt, startedAt + custodyWindow);
      const { flowId, sessionId } = claimed;
      const scope = issuer.select({ flowId, sessionId }, deadline);
      const prior = await issuer.read(scope, watch);
      const predecessor = prior.snapshot.active?.token;
      requireFieldPlan(
        predecessor?.command === "field-plan" &&
          prior.snapshot.transition?.predecessorOperationId === null,
      );
      const plan = claimed.authorize(
        prior.snapshot.context,
        predecessor,
        watch.requireLive(),
        { responseExpiresAt: deadline, signal: watch.signal },
      );
      requireFieldPlan(plan);
      staged = await issuer.issue(
        scope,
        prior,
        plan.reply.requestId,
        watch,
        trustedNow,
        (frame) =>
          plan.prepareNext(prior.snapshot.context, frame, watch.requireLive()),
      );
      if (
        !(await sendFieldPlanReply(
          { fields: plan.fields, submitDraftProof: staged.proof },
          staged,
          watch,
          write,
        ))
      ) {
        return unavailable();
      }
    } catch {
      return unavailable();
    } finally {
      claimed.discard();
      staged?.retire();
      watch.dispose();
    }
  }

  return Object.freeze({ acceptConsent, fieldPlan });
}
