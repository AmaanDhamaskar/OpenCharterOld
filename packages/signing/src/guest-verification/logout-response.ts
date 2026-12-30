// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { readGuestSessionId } from "../guest-credentials.ts";
import { observeAbort } from "../guest-redemption/contracts.ts";
import {
  logoutConfirmation,
  logoutHandoff,
  logoutPin,
  logoutReply,
  type LogoutWorker,
} from "./logout-contracts.ts";
import {
  guestCookieAttributes,
  privacyHeaders,
  unavailable,
  watchRequest,
  type Options,
} from "./response.ts";

const usedHandoffs = new WeakSet<object>();

export function revokedGuestLogout(flowId: string) {
  const headers = new Headers(privacyHeaders);
  const expiration = "=; " + guestCookieAttributes + "; Max-Age=0";
  headers.append(
    "Set-Cookie",
    "__Secure-oc-guest-session-" + flowId + expiration,
  );
  headers.append("Set-Cookie", "__Secure-oc-guest-pre-" + flowId + expiration);
  return new Response(null, { status: 204, headers });
}

/** Complete the T192 verified logout on the original admitted HTTP exchange. */
export async function respondToGuestLogout(
  input: unknown,
  options: Options,
  dispatch: LogoutWorker,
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
  let pinned: Omit<ReturnType<typeof logoutPin.parse>, "expiresAt"> | undefined;
  let confirmed: ReturnType<typeof logoutReply.parse> | undefined;
  try {
    let handoff: ReturnType<typeof logoutHandoff.parse> | undefined =
      logoutHandoff.parse(input);
    input = undefined;
    const { origin, flowId } = handoff.request;
    const sessionId = readGuestSessionId(handoff.request.cookie);
    const requestId = randomUUID();

    function reject(): never {
      watch.dispose();
      throw new Error("Guest logout unavailable.");
    }

    function pin(candidate: unknown) {
      const parsed = logoutPin.safeParse(candidate);
      if (!parsed.success || pinned) reject();
      const { expiresAt, ...operation } = parsed.data;
      if (
        operation.requestId !== requestId ||
        operation.origin !== origin ||
        operation.flowId !== flowId ||
        operation.target.sessionId !== sessionId
      ) {
        reject();
      }
      watch.requireLive(expiresAt);
      pinned = operation;
    }

    function confirm(candidate: unknown) {
      const parsed = logoutConfirmation.safeParse(candidate);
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

    const reply = logoutReply.parse(await observeAbort(work, watch.signal));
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
