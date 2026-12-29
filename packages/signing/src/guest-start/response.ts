// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { bindingWindow, time } from "../guest-proofs/contracts.ts";
import {
  startAdmission,
  startProjection,
  type StartDispatch,
} from "./contracts.ts";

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

/** Use for one admitted document request and its authenticated private exchange. */
export async function respondToGuestStart(
  input: unknown,
  trustedNow: () => number,
  dispatch: (request: StartDispatch) => Promise<unknown>,
) {
  const request = startAdmission.safeParse(input);
  if (!request.success) return unavailable();

  try {
    const operationId = randomUUID();
    const reply = startProjection.safeParse(
      await dispatch(Object.freeze({ ...request.data, operationId })),
    );
    if (!reply.success || reply.data.operationId !== operationId)
      return unavailable();

    const { expiresAt, cookie, tab } = reply.data;
    const remaining = expiresAt - time.parse(trustedNow());
    const maxAge = Math.floor(remaining / 1000);
    if (remaining > bindingWindow || maxAge < 1) return unavailable();

    return new Response(JSON.stringify(tab), {
      status: 200,
      headers: {
        ...privacyHeaders,
        "Set-Cookie": `__Secure-oc-guest-pre-${tab.flowId}=${cookie}; Secure; HttpOnly; SameSite=Strict; Path=/signing/guest/; Max-Age=${maxAge}`,
      },
    });
  } catch {
    return unavailable();
  }
}
