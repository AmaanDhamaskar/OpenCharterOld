// SPDX-License-Identifier: AGPL-3.0-or-later

import { TextEncoder } from "node:util";
import { maxGuestMetadataBytes } from "../guest-browser/request-admission.ts";
import { observeAbort } from "../guest-redemption/contracts.ts";
import type { DraftGuard } from "./field-plan-contracts.ts";
import { requireFieldPlan } from "./field-plan-issuance.ts";
import { privacyHeaders, watchRequest } from "./response.ts";

/** Resolves only when the full reply finishes writing on the initiating exchange. */
export type FieldPlanWriter = (
  response: Response,
  guard: DraftGuard,
) => Promise<void>;

export async function sendFieldPlanReply(
  reply: object,
  delivery: Readonly<{
    expiresAt: number;
    requireLive?: () => void;
    delivered: () => void;
  }>,
  request: ReturnType<typeof watchRequest>,
  write: FieldPlanWriter,
) {
  const watch = watchRequest(
    request.requireLive,
    delivery.expiresAt,
    request.signal,
  );
  let bytes: Uint8Array | undefined;
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let pulled = false;
  let started = false;

  function abort() {
    controller?.error(new Error("Guest draft unavailable."));
  }

  try {
    const body = new TextEncoder().encode(JSON.stringify(reply));
    bytes = body;
    requireFieldPlan(body.length <= maxGuestMetadataBytes);
    const stream = new ReadableStream<Uint8Array>(
      {
        start(value) {
          controller = value;
          watch.signal.addEventListener("abort", abort, { once: true });
        },
        pull(value) {
          watch.requireLive();
          delivery.requireLive?.();
          value.enqueue(body);
          value.close();
          pulled = true;
        },
        cancel() {
          watch.dispose();
        },
      },
      { highWaterMark: 0 },
    );
    const headers = new Headers(privacyHeaders);
    headers.set("Content-Length", String(body.length));
    const response = new Response(stream, { status: 200, headers });
    watch.requireLive();
    started = true;
    await observeAbort(
      write(
        response,
        Object.freeze({
          signal: watch.signal,
          requireLive: watch.requireLive,
        }),
      ),
      watch.signal,
    );
    watch.requireLive();
    requireFieldPlan(pulled);
    delivery.delivered();
  } catch {
    abort();
  } finally {
    watch.signal.removeEventListener("abort", abort);
    watch.dispose();
    bytes?.fill(0);
  }
  // The caller can send a fallback only before the original transport is used.
  return started;
}
