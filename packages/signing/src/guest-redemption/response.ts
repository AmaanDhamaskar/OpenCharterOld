// SPDX-License-Identifier: AGPL-3.0-or-later

import { time } from "../guest-browser/contracts.ts";
import {
  codeEntryReply,
  custodyWindow,
  observeAbort,
  redeemHandoff,
  type RedeemHandoff,
} from "./contracts.ts";
import {
  continueHandoff,
  type ContinueHandoff,
} from "./continuation-contracts.ts";

const privacyHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "Content-Type": "application/json; charset=utf-8",
  "Content-Security-Policy":
    "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
};

function unavailable() {
  return new Response('{"error":"Unable to continue."}', {
    status: 400,
    headers: privacyHeaders,
  });
}

/** Use once on the authenticated exchange for the initiating HTTP request. */
export async function respondToGuestRedemption(
  input: unknown,
  trustedNow: () => number,
  dispatch: (request: RedeemHandoff, signal: AbortSignal) => Promise<unknown>,
  signal: AbortSignal,
) {
  const admitted = redeemHandoff.safeParse(input);
  if (!admitted.success) return unavailable();
  return respondToCodeEntry(admitted.data, trustedNow, dispatch, signal);
}

/** Use once for the initiating document's explicit T166 continue command. */
export async function respondToGuestCodeContinuation(
  input: unknown,
  trustedNow: () => number,
  dispatch: (request: ContinueHandoff, signal: AbortSignal) => Promise<unknown>,
  signal: AbortSignal,
) {
  const admitted = continueHandoff.safeParse(input);
  if (!admitted.success) return unavailable();
  return respondToCodeEntry(admitted.data, trustedNow, dispatch, signal);
}

async function respondToCodeEntry<
  Request extends { request: { flowId: string } },
>(
  input: Request,
  trustedNow: () => number,
  dispatch: (request: Request, signal: AbortSignal) => Promise<unknown>,
  signal: AbortSignal,
) {
  if (signal.aborted) return unavailable();

  try {
    const result = codeEntryReply.safeParse(
      await observeAbort(dispatch(input, signal), signal),
    );
    const now = time.parse(trustedNow());
    if (
      signal.aborted ||
      !result.success ||
      result.data.tab.flowId !== input.request.flowId ||
      result.data.expiresAt <= now ||
      result.data.expiresAt - now > custodyWindow
    ) {
      return unavailable();
    }
    return new Response(JSON.stringify(result.data.tab), {
      status: 200,
      headers: privacyHeaders,
    });
  } catch {
    return unavailable();
  }
}
