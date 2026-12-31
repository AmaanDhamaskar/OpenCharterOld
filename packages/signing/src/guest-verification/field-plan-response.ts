// SPDX-License-Identifier: AGPL-3.0-or-later

import { TextEncoder } from "node:util";
import { maxGuestMetadataBytes } from "../guest-browser/request-admission.ts";
import { requireFieldPlan } from "./field-plan-issuance.ts";
import { privacyHeaders, type watchRequest } from "./response.ts";

/** The broker must consume this body on the exact initiating exchange. */
export function sendFieldPlanReply(
  reply: object,
  delivery: Readonly<{
    expiresAt: number;
    retire: () => void;
    delivered: () => void;
  }>,
  watch: ReturnType<typeof watchRequest>,
) {
  const { expiresAt, retire, delivered } = delivery;
  const bytes = new TextEncoder().encode(JSON.stringify(reply));
  let active: ReadableStreamDefaultController<Uint8Array> | undefined;

  function stop(sent: boolean) {
    watch.signal.removeEventListener("abort", abort);
    active = undefined;
    bytes.fill(0);
    if (sent) delivered();
    else retire();
    watch.dispose();
  }

  function abort() {
    active?.error(new Error("Guest draft unavailable."));
    stop(false);
  }

  try {
    requireFieldPlan(bytes.length <= maxGuestMetadataBytes);
    watch.requireLive(expiresAt);
    const stream = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          active = controller;
          watch.signal.addEventListener("abort", abort, { once: true });
        },
        pull(controller) {
          try {
            watch.requireLive(expiresAt);
            controller.enqueue(bytes.slice());
            controller.close();
            stop(true);
          } catch {
            if (active) abort();
          }
        },
        cancel() {
          stop(false);
        },
      },
      { highWaterMark: 0 },
    );
    const headers = new Headers(privacyHeaders);
    headers.set("Content-Length", String(bytes.length));
    return new Response(stream, { status: 200, headers });
  } catch {
    if (active) active.error(new Error("Guest draft unavailable."));
    watch.signal.removeEventListener("abort", abort);
    active = undefined;
    bytes.fill(0);
    retire();
    throw new Error("Guest draft unavailable.");
  }
}
