// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { loadGuestCredentials } from "../guest-credentials.ts";
import { verificationWindow } from "../guest-proofs/contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  configuration,
  pendingStart,
  preparedFirstCode,
  redeemHandoff,
  workerState,
  type PrepareArguments,
  type RedemptionAdapter,
} from "./contracts.ts";

const unavailable = "unavailable";
const operationLimit = 5_000;
const submitLimit = 500;

function deny(): never {
  throw new Error("Guest redemption unavailable.");
}

/** Configure only in the credential worker with an independently qualified adapter. */
export function loadGuestRedemptionWorker(
  settings: unknown,
  adapter: RedemptionAdapter,
) {
  const parsed = configuration.safeParse(settings);
  if (!parsed.success) {
    throw new Error("Invalid guest redemption configuration.");
  }
  const { companyId, origin, invitationKeyVersion, proofKeyGeneration } =
    parsed.data;
  const proofs = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: proofKeyGeneration,
  });
  const credentials = loadGuestCredentials(invitationKeyVersion);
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

    function abort() {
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
        const found = pendingStart.safeParse(await readStart(selector, signal));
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
        let finished = false;
        let admittedUntil = maximumAdmission;
        checkCustody();
        const committed = await runFirstCodeTransaction(async (commands) => {
          try {
            if (entered || !observation) deny();
            entered = true;
            const { prepare, continueFirstCode } = commands;
            const beforePrepare = liveNow(maximumAdmission);
            const result = await prepare(args, signal);
            const submitBy = Math.min(
              deadline,
              performance.now() + submitLimit,
            );
            const row = preparedFirstCode.safeParse(result);
            if (!row.success || !observation) deny();
            const locked = row.data;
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
            admittedUntil = Math.min(admissionExpiresAt, challengeExpiresAt);
            Object.freeze(current.context);
            const checked = Object.freeze({
              args,
              prepared: Object.freeze(locked),
              start: Object.freeze({
                binding: Object.freeze(binding),
                current: Object.freeze(current),
              }),
              submitBy,
            });
            liveNow(admittedUntil);
            if (performance.now() >= submitBy) deny();
            const outcome = await continueFirstCode(checked, signal);
            liveNow(admittedUntil);
            if (outcome !== "finished") deny();
            finished = true;
          } catch {
            abort();
            deny();
          }
        }, signal);

        liveNow(admittedUntil);
        if (!finished || committed !== "committed") deny();
        completed = true;
        return "completed";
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
