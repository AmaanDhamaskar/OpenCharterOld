import {
  agentWireLimits,
  encodeAgentFrame,
  parseAgentRequest,
  readAgentStream,
  type AgentWireEvent,
  type AgentWireRequest,
} from "@opencharter/core";
import { timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  failPrivateRequest,
  privateRequestDeadlineMs,
  readPrivateRequestBody,
  readPrivateRequestHeaders,
  startPrivateRequest,
} from "../../private-http.ts";
import type { createWorkerAssistant } from "../assistant/index.ts";
import type { createWorkerClosure } from "../closure/index.ts";
import { decodeIntegerRpcJson } from "../journal/rpc-json.ts";
import { claimsSchema } from "../journal/schema.ts";
import { AgentRouteDenied, type createAgentRouteSupabase } from "./supabase.ts";

export const agentRunPath = "/agent/run";
export const agentBrokerSecretPattern = /^[A-Za-z0-9_-]{32,128}(?![\s\S])/u;

type WorkerAgent = Pick<
  NonNullable<ReturnType<typeof createAgentRouteSupabase>>,
  "confirmRegistration"
> & {
  brokerSecret: string;
  assistant: NonNullable<ReturnType<typeof createWorkerAssistant>>;
  closure: NonNullable<ReturnType<typeof createWorkerClosure>>;
};

export type AgentRouteOptions = {
  worker?: WorkerAgent | null;
  deadlineMs?: number;
};

const id = claimsSchema.shape.session_id;
const obligationStatus = z.enum(["open", "completed"]);
const selection = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("list"),
    status: obligationStatus.optional(),
  }),
  z.strictObject({
    kind: z.literal("exact"),
    obligationId: id,
    revision: z.int().min(1).max(2_147_483_647),
    status: obligationStatus,
  }),
]);

function readSelection(value: string | undefined) {
  if (!value || value.length > 256) return undefined;
  try {
    const parsed = selection.safeParse(decodeIntegerRpcJson(value));
    if (parsed.success) return parsed.data;
  } catch {
    // Selection diagnostics can include private text.
  }
}

function frameBytes(
  request: AgentWireRequest,
  sequence: number,
  event: AgentWireEvent,
) {
  const bytes = encodeAgentFrame(request, sequence, event);
  if (!bytes) throw new Error();
  return bytes;
}

function boundedFrames(
  produce: (write: (frame: Uint8Array) => void) => Promise<void>,
  signal: AbortSignal,
) {
  let total = 0;
  let frames = 0;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      void produce((frame) => {
        signal.throwIfAborted();
        total += frame.byteLength;
        frames++;
        if (
          frames > agentWireLimits.frames ||
          frame.byteLength === 0 ||
          frame.byteLength > agentWireLimits.frameBytes + 1 ||
          total > agentWireLimits.streamBytes
        ) {
          throw new Error();
        }
        controller.enqueue(Uint8Array.from(frame));
      })
        .then(() => controller.close())
        .catch(() => controller.error(new Error()));
    },
  });
}

export function createAgentRunRoute({
  worker,
  deadlineMs = privateRequestDeadlineMs,
}: AgentRouteOptions) {
  const secret =
    worker && agentBrokerSecretPattern.test(worker.brokerSecret)
      ? Buffer.from(worker.brokerSecret)
      : null;
  return async (request: IncomingMessage, response: ServerResponse) => {
    const activity = startPrivateRequest(request, response, deadlineMs);
    const stop = new AbortController();
    const signal = AbortSignal.any([activity.signal, stop.signal]);
    const headers = readPrivateRequestHeaders(
      request,
      agentRunPath,
      agentWireLimits.requestBytes,
    );
    if (headers.status !== 200)
      return failPrivateRequest(response, headers.status);
    if (!worker || !secret) return failPrivateRequest(response, 503);
    if (request.httpVersion !== "1.1") return failPrivateRequest(response, 400);

    const broker = request.headersDistinct["x-opencharter-worker-secret"];
    if (
      broker?.length !== 1 ||
      !agentBrokerSecretPattern.test(broker[0]) ||
      broker[0].length !== secret.length ||
      !timingSafeEqual(Buffer.from(broker[0]), secret)
    ) {
      return failPrivateRequest(response, 401);
    }
    const session = request.headersDistinct["x-opencharter-agent-session"];
    const modeHeader = request.headersDistinct["x-opencharter-agent-mode"];
    const mode = modeHeader?.length === 1 ? modeHeader[0] : undefined;
    if (
      session?.length !== 1 ||
      !id.safeParse(session[0]).success ||
      (mode !== "start" && mode !== "recover")
    ) {
      return failPrivateRequest(response, 400);
    }

    try {
      const body = await readPrivateRequestBody(
        request,
        agentWireLimits.requestBytes,
      );
      activity.checkDeadline();
      if (body.status !== 200) return failPrivateRequest(response, body.status);
      if (!request.complete) return failPrivateRequest(response, 400);

      // Only the authenticated broker can supply this accepted registration.
      const registered = parseAgentRequest(body.bytes);
      if (!registered) return failPrivateRequest(response, 400);
      const selections =
        request.headersDistinct["x-opencharter-agent-selection"];
      const complianceSelection = readSelection(selections?.[0]);
      if (
        registered.command.task === "compliance_obligations"
          ? selections?.length !== 1 || !complianceSelection
          : selections !== undefined
      ) {
        return failPrivateRequest(response, 400);
      }

      const registration = {
        request: registered,
        originalSessionId: session[0],
        accessToken: headers.token,
        complianceSelection,
      };
      const recheck = await worker.confirmRegistration(
        registered,
        registration.accessToken,
        registration.originalSessionId,
        signal,
      );
      activity.checkDeadline();

      const closure = registered.command.task === "compliance_close";
      const frames = boundedFrames(async (write) => {
        const input = { bytes: body.bytes, registration, cancellation: signal };
        if (!closure) return worker.assistant({ ...input, mode, write });

        const accepted = { type: "progress", step: "accepted" } as const;
        write(frameBytes(registered, 0, accepted));
        const summary = await worker.closure(input);
        activity.checkDeadline();
        if (summary.kind !== "paused") throw new Error();
        const {
          actionId,
          effect,
          obligationId,
          obligationRevision,
          evidence,
          proposedAt,
          expiresAt,
        } = summary;
        write(
          frameBytes(registered, 1, {
            type: "final",
            result: {
              kind: "pending_action",
              actionId,
              effect,
              obligationId,
              obligationRevision,
              evidence,
              proposedAt,
              expiresAt,
            },
          }),
        );
      }, signal);

      let sequence = 0;
      for await (const event of readAgentStream(frames, registered, signal)) {
        if (event.type === "final" && event.result.kind !== "failure") {
          await recheck(closure ? "running" : "succeeded");
        }
        activity.checkDeadline();
        const frame = frameBytes(registered, sequence++, event);
        activity.checkDeadline();
        if (!response.headersSent) {
          response.writeHead(200, {
            Connection: "close",
            "Content-Type": "application/x-ndjson; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          });
        }
        if (event.type === "final") {
          response.end(frame);
        } else if (!response.write(frame)) {
          await once(response, "drain", { signal });
        }
      }
    } catch (error) {
      if (response.headersSent) response.destroy();
      else
        failPrivateRequest(
          response,
          error instanceof AgentRouteDenied ? 403 : 503,
        );
    } finally {
      stop.abort();
    }
  };
}
