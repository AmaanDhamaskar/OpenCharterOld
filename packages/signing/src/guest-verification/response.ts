// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { z } from "zod";
import { time } from "../guest-browser/contracts.ts";
import { bindingWindow } from "../guest-proofs/contracts.ts";
import { custodyWindow, observeAbort } from "../guest-redemption/contracts.ts";
import {
  operationConfirmation,
  operationPin,
  verificationReply,
  verificationResultDigest,
  verifyHandoff,
  type VerifyWorker,
} from "./contracts.ts";

export const privacyHeaders = Object.freeze({
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "Content-Type": "application/json; charset=utf-8",
  "Content-Security-Policy":
    "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
});

export const guestCookieAttributes =
  "Secure; HttpOnly; SameSite=Strict; Path=/signing/guest/";
const usedHandoffs = new WeakSet<object>();

export function unavailable() {
  return new Response('{"error":"Unable to continue."}', {
    status: 400,
    headers: privacyHeaders,
  });
}

export function watchRequest(
  trustedNow: () => number,
  requestExpiresAt: number,
  external: AbortSignal,
) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  external.addEventListener("abort", cancel, { once: true });
  if (external.aborted) cancel();

  let last: number | undefined;
  let deadline = time.safeParse(requestExpiresAt).data ?? 0;
  let stopAt = Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function requireLive(earlierDeadline = deadline) {
    try {
      const sampledAt = performance.now();
      const now = time.parse(trustedNow());
      deadline = Math.min(deadline, time.parse(earlierDeadline));
      if (last === undefined) {
        deadline = Math.min(deadline, now + custodyWindow);
      }

      const nextStop = Math.min(stopAt, sampledAt + (deadline - now));
      const remaining = nextStop - performance.now();
      if (
        controller.signal.aborted ||
        (last !== undefined && now < last) ||
        remaining <= 0
      ) {
        throw new Error();
      }

      last = now;
      if (nextStop < stopAt) {
        stopAt = nextStop;
        clearTimeout(timer);
        timer = setTimeout(cancel, Math.floor(remaining));
        timer.unref();
      }
      return now;
    } catch {
      cancel();
      throw new Error("Guest verification unavailable.");
    }
  }

  function dispose() {
    clearTimeout(timer);
    external.removeEventListener("abort", cancel);
    cancel();
  }

  return { requireLive, signal: controller.signal, dispose };
}

function freshProofs(previous: readonly string[], next: readonly string[]) {
  const secrets = [...previous, ...next].map((proof) => proof.slice(4));
  return new Set(secrets).size === secrets.length;
}

export type Options = Readonly<{
  trustedNow: () => number;
  requestExpiresAt: number;
  signal: AbortSignal;
}>;

/** Use on the T166 handoff owned by one authenticated, original HTTP request. */
export async function respondToGuestVerification(
  input: unknown,
  options: Options,
  dispatch: VerifyWorker,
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
  let pinnedOperation: string | undefined;
  let confirmedResult:
    | Pick<z.output<typeof operationConfirmation>, "outcome" | "resultDigest">
    | undefined;
  try {
    let handoff: z.output<typeof verifyHandoff> | undefined =
      verifyHandoff.parse(input);
    input = undefined;
    const { origin, flowId, challengeId } = handoff.request;
    const pendingProofs = [handoff.request.tab, handoff.request.proof];
    const requestId = randomUUID();

    function matchesRequest(candidate: {
      requestId: string;
      origin: string;
      flowId: string;
    }) {
      return (
        candidate.requestId === requestId &&
        candidate.origin === origin &&
        candidate.flowId === flowId
      );
    }

    function rejectExchange(): never {
      watch.dispose();
      throw new Error("Guest verification unavailable.");
    }

    function pin(candidate: unknown) {
      const parsed = operationPin.safeParse(candidate);
      if (
        pinnedOperation !== undefined ||
        !parsed.success ||
        !matchesRequest(parsed.data) ||
        parsed.data.target.challengeId !== challengeId
      ) {
        rejectExchange();
      }
      const { target, transaction, expiresAt } = parsed.data;
      watch.requireLive(expiresAt);
      pinnedOperation = JSON.stringify([target, transaction]);
    }

    function confirm(candidate: unknown) {
      const parsed = operationConfirmation.safeParse(candidate);
      if (
        pinnedOperation === undefined ||
        confirmedResult !== undefined ||
        !parsed.success ||
        !matchesRequest(parsed.data)
      ) {
        rejectExchange();
      }
      const { target, transaction, outcome, resultDigest } = parsed.data;
      if (JSON.stringify([target, transaction]) !== pinnedOperation) {
        rejectExchange();
      }
      watch.requireLive();
      confirmedResult = { outcome, resultDigest };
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

    const reply = verificationReply.parse(
      await observeAbort(work, watch.signal),
    );
    const { result } = reply;
    if (
      confirmedResult === undefined ||
      !matchesRequest(reply) ||
      confirmedResult.outcome !== result.outcome ||
      confirmedResult.resultDigest !== verificationResultDigest(result)
    ) {
      return unavailable();
    }

    const now = watch.requireLive();
    if (result.outcome === "metered_denial") {
      const { tab, expiresAt } = result.codeEntry;
      if (
        tab.flowId !== flowId ||
        tab.challengeId !== challengeId ||
        expiresAt <= now ||
        expiresAt - now > custodyWindow ||
        !freshProofs(pendingProofs, Object.values(tab.commands))
      ) {
        return unavailable();
      }
      return new Response(JSON.stringify(tab), {
        status: 200,
        headers: privacyHeaders,
      });
    }

    const { tab, cookie, expiresAt } = result;
    const remaining = expiresAt - now;
    const maxAge = Math.floor(remaining / 1000);
    if (
      tab.flowId !== flowId ||
      remaining > bindingWindow ||
      maxAge < 1 ||
      !freshProofs(pendingProofs, [tab.proof, ...Object.values(tab.commands)])
    ) {
      return unavailable();
    }

    const headers = new Headers(privacyHeaders);
    headers.append(
      "Set-Cookie",
      `__Secure-oc-guest-session-${flowId}=${cookie}; ${guestCookieAttributes}; Max-Age=${maxAge}`,
    );
    headers.append(
      "Set-Cookie",
      `__Secure-oc-guest-pre-${flowId}=; ${guestCookieAttributes}; Max-Age=0`,
    );
    return new Response(JSON.stringify(tab), { status: 200, headers });
  } catch {
    return unavailable();
  } finally {
    pinnedOperation = undefined;
    confirmedResult = undefined;
    watch.dispose();
  }
}
