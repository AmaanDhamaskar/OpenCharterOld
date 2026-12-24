import "server-only";

import { agentWireLimits } from "@opencharter/core";
import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { authorizeAssistantSelection } from "../../../lib/agent/evidence/index.ts";
import { utcMicros } from "../../../lib/agent/evidence/contracts.ts";
import { AgentRunError } from "../../../lib/agent/run/index.ts";
import { projectAssistantBrowserStream } from "../../../lib/agent/stream/server.ts";
import {
  createAgentWorkerTransport,
  verifyAgentBrokerSession,
} from "../../../lib/agent/transport.ts";
import { appOrigin } from "../../../lib/auth/config.ts";

export const runtime = "nodejs";

const deadlineMs = 60_000;
const statuses = {
  invalid_request: 400,
  unauthenticated: 401,
  forbidden: 403,
  cancelled: 408,
  too_large: 413,
  unsupported_format: 415,
  unavailable: 503,
  timeout: 504,
} as const;
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;

async function readSubmission(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  length: string | null,
) {
  signal.throwIfAborted();
  const reader = body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });

  const bytes = new Uint8Array(agentWireLimits.requestBytes);
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (size + value.byteLength > bytes.length)
        return { code: "too_large" } as const;
      bytes.set(value, size);
      size += value.byteLength;
    }
    const decoded = decodeProposalJsonBytes(bytes.subarray(0, size));
    return decoded.ok && (length === null || size === Number(length))
      ? { input: decoded.value }
      : ({ code: "invalid_request" } as const);
  } catch {
    signal.throwIfAborted();
    return { code: "invalid_request" } as const;
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  function fail(code: keyof typeof statuses) {
    if (!request.bodyUsed) void request.body?.cancel().catch(() => {});
    return Response.json({ code }, { status: statuses[code], headers });
  }

  const origin = appOrigin();
  if (!origin) return fail("unavailable");
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (
    request.headers.get("Origin") !== origin.origin ||
    request.headers.get("Host")?.toLowerCase() !== origin.host ||
    (fetchSite !== null && fetchSite !== "same-origin")
  ) {
    return fail("forbidden");
  }

  if (
    new URL(request.url).search ||
    request.headers.has("Sec-Purpose") ||
    request.headers.has("Purpose") ||
    !request.body
  ) {
    return fail("invalid_request");
  }
  if (
    !jsonType.test(request.headers.get("Content-Type") ?? "") ||
    request.headers.has("Content-Encoding")
  ) {
    return fail("unsupported_format");
  }
  const length = request.headers.get("Content-Length");
  if (length !== null && !/^\d+$/u.test(length)) return fail("invalid_request");
  if (length !== null && Number(length) > agentWireLimits.requestBytes)
    return fail("too_large");

  const expires = performance.now() + deadlineMs;
  const timeout = AbortSignal.timeout(deadlineMs);
  const signal = AbortSignal.any([request.signal, timeout]);
  function check(cancellation: AbortSignal) {
    cancellation.throwIfAborted();
    if (performance.now() >= expires) throw new AgentRunError("timeout");
  }
  try {
    const submission = await readSubmission(request.body, signal, length);
    check(signal);
    if (submission.code) return fail(submission.code);

    const dispatch = createAgentWorkerTransport();
    const selection = await authorizeAssistantSelection(
      submission.input,
      signal,
    );
    check(signal);
    const registration = await selection.register();
    check(signal);
    const registered = registration.request;
    const bearer = registration.getBearer();
    const verifyEvidence = selection.bindRegistration(registered, bearer);
    const sessionId = await verifyAgentBrokerSession(
      registered,
      bearer,
      registration.expiresAt,
      signal,
    );
    check(signal);
    if (registration.getBearer() !== bearer)
      throw new AgentRunError("unauthenticated");

    const upstream = await dispatch(
      registered,
      bearer,
      sessionId,
      selection.complianceSelection,
      signal,
    );
    try {
      check(signal);
      return new Response(
        projectAssistantBrowserStream(
          upstream,
          registered,
          async (result, cancellation) => {
            check(cancellation);
            try {
              if (!(await verifyEvidence(result, cancellation))) return false;
              await registration.recheck(registered, cancellation);
              check(cancellation);
              if (registration.getBearer() !== bearer) return false;
              return (
                result.kind !== "pending_action" ||
                utcMicros(result.expiresAt) >
                  utcMicros(new Date().toISOString())
              );
            } catch (error) {
              if (
                error instanceof AgentRunError &&
                (error.code === "forbidden" || error.code === "unauthenticated")
              ) {
                return false;
              }
              throw error;
            }
          },
          signal,
        ),
        {
          headers: {
            ...headers,
            "Content-Type": "application/x-ndjson; charset=utf-8",
          },
        },
      );
    } catch (error) {
      void upstream.cancel().catch(() => {});
      throw error;
    }
  } catch (error) {
    if (request.signal.aborted) return fail("cancelled");
    if (timeout.aborted) return fail("timeout");
    return fail(error instanceof AgentRunError ? error.code : "unavailable");
  }
}
