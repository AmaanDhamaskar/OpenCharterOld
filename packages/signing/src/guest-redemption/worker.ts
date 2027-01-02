// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { InitialDeliveryAdapters } from "../delivery/initial-delivery-contracts.ts";
import type { RetainedCodeDelivery } from "../delivery/initial-delivery-custody.ts";
import { deliverInitialSigningMail } from "../delivery/initial-delivery.ts";
import { loadGuestCredentials } from "../guest-credentials.ts";
import { verificationWindow } from "../guest-proofs/contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  codeEntryReply,
  configuration,
  observeAbort,
  pendingStart,
  prepareReply,
  redeemHandoff,
  workerState,
  type PrepareArguments,
  type RedemptionAdapter,
} from "./contracts.ts";
import { createCodeCustody } from "./custody.ts";
import {
  confirmedCommit,
  deny,
  issueFirstCode,
  submission,
} from "./issuance.ts";

const unavailable = "unavailable" as const;
const operationLimit = 5_000;
const submitLimit = 500;

/** Configure only in the credential worker with an independently qualified adapter. */
export function loadGuestRedemptionWorker(
  settings: unknown,
  adapter: RedemptionAdapter,
  codeDelivery?: Readonly<{
    adapters: InitialDeliveryAdapters;
    onRetained: (delivery: RetainedCodeDelivery) => undefined;
  }>,
) {
  const parsed = configuration.safeParse(settings);
  if (!parsed.success) {
    throw new Error("Invalid guest redemption configuration.");
  }
  const {
    companyId,
    origin,
    invitationKeyVersion,
    proofKeyGeneration,
    servicePrincipalId,
    workerInstanceId,
  } = parsed.data;
  const proofs = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: proofKeyGeneration,
  });
  const credentials = loadGuestCredentials(invitationKeyVersion);
  const holdCode = createCodeCustody();
  const { readState, readStart, runFirstCodeTransaction } = adapter;
  const deliveryAdapters = codeDelivery?.adapters;
  const onCodeRetained = codeDelivery?.onRetained;

  function readActiveState() {
    const state = workerState.safeParse(readState());
    if (
      !state.success ||
      state.data.invitationKeyVersion !== invitationKeyVersion ||
      state.data.proofKeyGeneration !== proofKeyGeneration ||
      state.data.now >= state.data.authorityExpiresAt
    ) {
      deny();
    }
    return state.data;
  }

  function authenticateInvitation(
    family: PrepareArguments["family"],
    invitation: string,
    now: number,
  ) {
    if (family === "viewer") {
      return credentials.verifyInvitation(invitation, companyId, "view", now);
    }

    const sign = credentials.verifyInvitation(
      invitation,
      companyId,
      "sign",
      now,
    );
    const final = credentials.verifyInvitation(
      invitation,
      companyId,
      "final-confirmation",
      now,
    );
    if (sign && !final) return sign;
  }

  function ownObservation(
    observation: ReturnType<typeof redeemHandoff.parse> | undefined,
  ) {
    let started = false;
    let closed = false;
    const cancellation = new AbortController();
    const { signal } = cancellation;
    let custody: ReturnType<typeof holdCode> | undefined;
    let tentative: Awaited<ReturnType<typeof issueFirstCode>> | undefined;

    let deadline = performance.now() + operationLimit;
    let timeout = setTimeout(abort, operationLimit);
    let submitTimeout: ReturnType<typeof setTimeout> | undefined;

    function finishedSubmitting() {
      clearTimeout(submitTimeout);
      submitTimeout = undefined;
    }

    function abort() {
      custody?.dispose();
      custody = undefined;
      tentative = undefined;
      if (closed) return;
      closed = true;
      observation = undefined;
      clearTimeout(timeout);
      finishedSubmitting();
      cancellation.abort();
    }

    function checkDeadline() {
      if (closed) deny();
      if (performance.now() >= deadline) {
        abort();
        deny();
      }
    }

    // A later UTC sample can shorten the monotonic lifetime already promised.
    function limitDeadline(expiresBy: number) {
      if (expiresBy < deadline) {
        deadline = expiresBy;
        clearTimeout(timeout);
        timeout = setTimeout(abort, Math.ceil(deadline - performance.now()));
      }
      checkDeadline();
    }

    function observe<Value>(work: Promise<Value>) {
      return observeAbort(work, signal);
    }

    async function complete() {
      if (started || closed) return unavailable;
      started = true;
      let completed = false;

      try {
        checkDeadline();
        const sampledAt = performance.now();
        const initial = readActiveState();
        limitDeadline(sampledAt + (initial.authorityExpiresAt - initial.now));
        let lastNow = initial.now;

        function sampleLiveClock(expiresAt: number) {
          checkDeadline();
          const sampledAt = performance.now();
          const state = readActiveState();
          if (
            state.authorityExpiresAt !== initial.authorityExpiresAt ||
            state.now < lastNow
          ) {
            deny();
          }
          limitDeadline(sampledAt + (expiresAt - state.now));
          custody?.observeClock(state.now, sampledAt);
          lastNow = state.now;
          return { now: state.now, sampledAt };
        }

        function liveNow(expiresAt: number) {
          return sampleLiveClock(expiresAt).now;
        }

        if (!observation) deny();
        const selector = Object.freeze({
          companyId,
          flowId: observation.request.flowId,
        });
        const found = pendingStart.safeParse(
          await observe(readStart(selector, signal)),
        );
        if (!observation || !found.success) deny();
        const { binding, current } = found.data;
        if (binding.flowId !== selector.flowId) deny();
        const { family } = binding;
        const now = liveNow(binding.expiresAt);
        if (
          !proofs.verifyCurrent(
            binding,
            current,
            observation.request,
            "redeem",
            { expiresAt: binding.expiresAt, challenge: null },
            now,
          )
        ) {
          deny();
        }

        const invitation = authenticateInvitation(
          family,
          observation.invitation,
          now,
        );
        if (!invitation || invitation.scope.attemptId !== null) deny();
        const args: PrepareArguments = Object.freeze({
          ...selector,
          origin,
          family,
          bindingGeneration: binding.bindingGeneration,
          commandGeneration: current.context.generation,
          proofKeyGeneration,
          invitationKeyVersion,
          scope: Object.freeze(invitation.scope),
          invitationExpiresAt: invitation.expiresAt,
          invitationVerifier: invitation.verifier,
          operationId: randomUUID(),
          issuanceCommandId: randomUUID(),
          challengeId: randomUUID(),
          authorityExpiresAt: initial.authorityExpiresAt,
        });

        const maximumAdmission = Math.min(
          binding.expiresAt,
          args.invitationExpiresAt,
          args.authorityExpiresAt,
        );
        let entered = false;
        let commitGate: ReturnType<typeof submission> | undefined;
        liveNow(maximumAdmission);
        const committed = await observe(
          runFirstCodeTransaction(async (commands) => {
            try {
              if (entered || !observation) deny();
              entered = true;
              const beforePrepare = liveNow(maximumAdmission);
              const sentAt = performance.now();
              const result = await observe(commands.prepare(args, signal));
              const arrivedBy = performance.now();
              const prepared = prepareReply.safeParse(result);
              if (!prepared.success || !observation) deny();
              const { arrivedAt, row: locked } = prepared.data;
              const submitBy = arrivedAt + submitLimit;
              const { checkedAt, admissionExpiresAt, challengeExpiresAt } =
                locked;
              const lockedNow = liveNow(
                Math.min(
                  maximumAdmission,
                  admissionExpiresAt,
                  challengeExpiresAt,
                ),
              );
              const challengeLimit = checkedAt + verificationWindow;
              if (
                arrivedAt < sentAt ||
                arrivedAt > arrivedBy ||
                checkedAt < beforePrepare ||
                checkedAt > lockedNow ||
                admissionExpiresAt > maximumAdmission ||
                challengeExpiresAt >
                  Math.min(
                    challengeLimit,
                    binding.expiresAt,
                    args.authorityExpiresAt,
                  ) ||
                Math.min(admissionExpiresAt, challengeLimit) !==
                  Math.min(challengeExpiresAt, args.invitationExpiresAt) ||
                locked.startedAt !== binding.startedAt ||
                locked.expiresAt !== binding.expiresAt ||
                locked.cookieVerifier !== binding.cookieVerifier ||
                locked.tabVerifier !== binding.tabVerifier ||
                locked.redeemVerifier !== current.redeem ||
                locked.continueVerifier !== current.continue ||
                locked.logoutVerifier !== current.logout ||
                !proofs.verifyCurrent(
                  binding,
                  current,
                  observation.request,
                  "redeem",
                  { expiresAt: admissionExpiresAt, challenge: null },
                  lockedNow,
                )
              ) {
                deny();
              }

              const remainingToSubmit = submitBy - performance.now();
              if (remainingToSubmit <= 0) deny();
              submitTimeout = setTimeout(abort, Math.ceil(remainingToSubmit));

              observation = undefined;
              const resultOfIssue = await issueFirstCode({
                args,
                prepared: prepared.data,
                start: found.data,
                servicePrincipalId,
                workerInstanceId,
                commands,
                credentials,
                proofs,
                observe,
                liveNow,
                submitBy,
                finishedSubmitting,
                signal,
                hold(target, code) {
                  const { now, sampledAt } = sampleLiveClock(
                    target.custodyExpiresAt,
                  );
                  if (custody) deny();
                  custody = holdCode(target, code, now, sampledAt);
                },
              });
              const { target } = resultOfIssue;
              liveNow(target.custodyExpiresAt);
              tentative = resultOfIssue;
              commitGate = submission(() => {
                liveNow(target.custodyExpiresAt);
              });
              return Object.freeze({
                target,
                requireLive: commitGate.requireLive,
              });
            } catch {
              abort();
              deny();
            }
          }, signal),
        );

        if (!commitGate || !tentative || !custody) deny();
        commitGate.requireSubmitted();
        if (!confirmedCommit(committed, tentative.target)) deny();
        const reply = codeEntryReply.parse(tentative.reply);
        const nowToRelease = liveNow(reply.expiresAt);
        custody.retain(nowToRelease);
        if (onCodeRetained && deliveryAdapters) {
          const retained = custody;
          const { target, issuedAt, challengeExpiresAt } = tentative;
          const original = Object.freeze({
            kind: "code" as const,
            target,
            issuedAt,
            challengeExpiresAt,
          });
          let released = false;
          onCodeRetained(
            Object.freeze({
              original,
              deliver(channel, cancellation) {
                if (!released) return Promise.resolve(unavailable);
                return deliverInitialSigningMail(
                  {
                    original,
                    slot: retained.slot,
                    invalidation: retained.invalidation,
                    check() {
                      const sampledAt = performance.now();
                      const state = readActiveState();
                      if (
                        state.now < lastNow ||
                        state.authorityExpiresAt !== initial.authorityExpiresAt
                      ) {
                        retained.dispose();
                        deny();
                      }
                      retained.observeClock(state.now, sampledAt);
                      lastNow = state.now;
                    },
                    take: retained.take,
                    discard: retained.dispose,
                  },
                  channel,
                  deliveryAdapters,
                  cancellation,
                );
              },
            }),
          );
          liveNow(reply.expiresAt);
          released = true;
        }
        tentative = undefined;
        completed = true;
        return reply;
      } catch {
        return unavailable;
      } finally {
        if (completed) {
          closed = true;
          clearTimeout(timeout);
        } else {
          abort();
        }
      }
    }

    return Object.freeze({ complete, abort });
  }

  /** Own a single T166 observation from the authenticated broker. */
  return function beginGuestRedemption(input: unknown) {
    const handoff = redeemHandoff.safeParse(input);
    if (handoff.success && handoff.data.request.origin === origin) {
      return ownObservation(handoff.data);
    }
  };
}
