// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { observeAbort } from "../guest-redemption/contracts.ts";
import { revokedGuestLogout } from "../guest-verification/logout-response.ts";
import {
  unavailable,
  watchRequest,
  type Options,
} from "../guest-verification/response.ts";
import {
  pendingLogoutConfirmation,
  pendingLogoutHandoff,
  pendingLogoutPin,
  pendingLogoutReply,
  type PendingLogoutWorker,
} from "./pending-logout-contracts.ts";

const usedHandoffs = new WeakSet<object>();

/** Use only on the original admitted T166 logout exchange. */
export async function respondToPendingGuestLogout(
  input: unknown,
  options: Options,
  dispatch: PendingLogoutWorker,
) {
  const { trustedNow, requestExpiresAt, signal } = options;
  if (
    signal.aborted ||
    input === null ||
    typeof input !== "object" ||
    usedHandoffs.has(input)
  ) {
    return unavailable();
  }
  usedHandoffs.add(input);

  const watch = watchRequest(trustedNow, requestExpiresAt, signal);
  let pinned:
    | Omit<ReturnType<typeof pendingLogoutPin.parse>, "expiresAt">
    | undefined;
  let confirmed: ReturnType<typeof pendingLogoutReply.parse> | undefined;
  try {
    let handoff: ReturnType<typeof pendingLogoutHandoff.parse> | undefined =
      pendingLogoutHandoff.parse(input);
    input = undefined;
    const { origin, flowId, challengeId } = handoff.request;
    const stage = challengeId === null ? "redeem" : "code";
    const requestId = randomUUID();

    function reject(): never {
      watch.dispose();
      throw new Error("Guest logout unavailable.");
    }

    function pin(candidate: unknown) {
      const parsed = pendingLogoutPin.safeParse(candidate);
      if (!parsed.success || pinned) reject();
      const { expiresAt, ...operation } = parsed.data;
      if (
        operation.requestId !== requestId ||
        operation.origin !== origin ||
        operation.flowId !== flowId ||
        operation.selection.stage !== stage ||
        operation.selection.challengeId !== challengeId
      ) {
        reject();
      }
      watch.requireLive(expiresAt);
      pinned = operation;
    }

    function confirm(candidate: unknown) {
      const parsed = pendingLogoutConfirmation.safeParse(candidate);
      if (!parsed.success || confirmed) reject();
      const { reply } = parsed.data;
      if (!pinned || !same(reply, { ...pinned, status: "revoked" })) reject();
      watch.requireLive();
      confirmed = reply;
    }

    watch.requireLive();
    const work = dispatch(
      Object.freeze({
        ...handoff,
        requestId,
        request: Object.freeze(handoff.request),
      }),
      Object.freeze({
        pin,
        confirm,
        requireLive: watch.requireLive,
        signal: watch.signal,
      }),
    );
    handoff = undefined;

    const reply = pendingLogoutReply.parse(await observeAbort(work, watch.signal));
    if (!same(reply, confirmed)) return unavailable();
    watch.requireLive();
    return revokedGuestLogout(flowId);
  } catch {
    return unavailable();
  } finally {
    pinned = undefined;
    confirmed = undefined;
    watch.dispose();
  }
}
