import "server-only";

import { agentWireLimits } from "@opencharter/core";
import { AsyncLocalStorage } from "node:async_hooks";
import { authorizeAssistantSelection } from "../../../lib/agent/evidence/index.ts";
import { utcMicros } from "../../../lib/agent/evidence/contracts.ts";
import {
  assistantResponseHeaders,
  checkAssistantPost,
  readAssistantPost,
} from "../../../lib/agent/post.ts";
import { AgentRunError } from "../../../lib/agent/run/index.ts";
import {
  createAssistantResultReference,
  rememberAssistantRelease,
} from "../../../lib/agent/source/handoff.ts";
import { assistantResultReferenceHeader } from "../../../lib/agent/source/protocol.ts";
import { projectAssistantBrowserStream } from "../../../lib/agent/stream/server.ts";
import {
  createAgentWorkerTransport,
  verifyAgentBrokerSession,
} from "../../../lib/agent/transport.ts";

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

export async function POST(request: Request) {
  function fail(code: keyof typeof statuses) {
    if (!request.bodyUsed) void request.body?.cancel().catch(() => {});
    return Response.json(
      { code },
      { status: statuses[code], headers: assistantResponseHeaders },
    );
  }

  const boundary = checkAssistantPost(request, agentWireLimits.requestBytes);
  if (boundary.code) return fail(boundary.code);

  const expires = performance.now() + deadlineMs;
  const timeout = AbortSignal.timeout(deadlineMs);
  const signal = AbortSignal.any([request.signal, timeout]);
  function check(cancellation: AbortSignal) {
    cancellation.throwIfAborted();
    if (performance.now() >= expires) throw new AgentRunError("timeout");
  }
  try {
    const submission = await readAssistantPost(
      boundary.body,
      signal,
      boundary.length,
      agentWireLimits.requestBytes,
    );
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
      const reference = createAssistantResultReference();
      // Next can consume the response after leaving the route's request
      // context. Keep the original cookies available to fresh release checks.
      const recheck = AsyncLocalStorage.bind<
        Parameters<typeof projectAssistantBrowserStream>[2]
      >(async (result, cancellation) => {
        check(cancellation);
        try {
          if (!(await verifyEvidence(result, cancellation))) return false;
          await registration.recheck(registered, cancellation);
          check(cancellation);
          if (registration.getBearer() !== bearer) return false;
          return (
            result.kind !== "pending_action" ||
            utcMicros(result.expiresAt) > utcMicros(new Date().toISOString())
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
      });
      return new Response(
        projectAssistantBrowserStream(
          upstream,
          registered,
          recheck,
          signal,
          (result) =>
            rememberAssistantRelease(reference, registered, result, bearer),
        ),
        {
          headers: {
            ...assistantResponseHeaders,
            [assistantResultReferenceHeader]: reference,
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
