// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { loadGuestCredentials } from "../guest-credentials.ts";
import { verificationWindow } from "../guest-proofs/contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  codeEntryReply,
  configuration,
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

const unavailable = "unavailable";
const operationLimit = 5_000;
const submitLimit = 500;

/** Configure only in the credential worker with an independently qualified adapter. */
export function loadGuestRedemptionWorker(
  settings: unknown,
  adapter: RedemptionAdapter,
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

    function abort() {
      custody?.dispose();
      custody = undefined;
      tentative = undefined;
      if (closed) return;
      closed = true;
      observation = undefined;
      clearTimeout(timeout);
      cancellation.abort();
    }

    const deadline = performance.now() + operationLimit;
    const timeout = setTimeout(abort, operationLimit);

    function checkCustody() {
      if (closed || performance.now() >= deadline) deny();
    }

    async function observe<Value>(work: Promise<Value>) {
      let cancel: (() => void) | undefined;
      const interrupted = new Promise<never>((_, reject) => {
        cancel = () => reject(new Error("Guest redemption unavailable."));
        signal.addEventListener("abort", cancel, { once: true });
        if (signal.aborted) cancel();
      });
      try {
        return await Promise.race([work, interrupted]);
      } finally {
        if (cancel) signal.removeEventListener("abort", cancel);
      }
    }

    async function complete() {
      if (started || closed) return unavailable;
      started = true;
      let completed = false;

      try {
        checkCustody();
        const initial = readActiveState();
        let lastNow = initial.now;

        function liveNow(expiresAt = initial.authorityExpiresAt) {
          const state = readActiveState();
          checkCustody();
          if (
            state.authorityExpiresAt !== initial.authorityExpiresAt ||
            state.now < lastNow ||
            state.now >= expiresAt
          ) {
            deny();
          }
          lastNow = state.now;
          return state.now;
        }

        checkCustody();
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
        checkCustody();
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
              const submitBy = Math.min(deadline, arrivedAt + submitLimit);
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
                signal,
                hold(target, code) {
                  liveNow(target.custodyExpiresAt);
                  if (custody) deny();
                  custody = holdCode(target, code);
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
