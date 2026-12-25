import {
  agentHistoryLimits,
  agentHistoryPath,
  encodeAgentHistoryResponse,
  parseAgentHistoryRequest,
} from "@opencharter/core";
import type { IncomingMessage, ServerResponse } from "node:http";
import { failPrivateRequest, startPrivateRequest } from "../../private-http.ts";
import { agentBrokerSecretPattern } from "../http/route.ts";
import {
  AgentHistoryAccessError,
  AgentHistoryAuthenticationError,
} from "./access/transport.ts";
import {
  historyMediaType,
  readHistoryBody,
  readHistoryHeaders,
} from "./http-request.ts";
import type { createWorkerAgentHistory } from "./index.ts";

export type AgentHistoryRouteOptions = {
  worker?: {
    brokerSecret: string;
    read: NonNullable<ReturnType<typeof createWorkerAgentHistory>>;
  };
  deadlineMs?: number;
};

function sendHistory(response: ServerResponse, bytes: Uint8Array) {
  const clear = () => {
    bytes.fill(0);
    response.off("finish", clear);
    response.off("close", clear);
  };
  response.once("finish", clear);
  response.once("close", clear);
  try {
    response.writeHead(200, {
      Connection: "close",
      "Content-Type": historyMediaType,
      "Content-Length": bytes.byteLength,
      "X-Content-Type-Options": "nosniff",
    });
    response.end(bytes);
  } catch {
    clear();
    throw new Error();
  }
}

export function createAgentHistoryRoute({
  worker,
  deadlineMs = agentHistoryLimits.deadlineMs,
}: AgentHistoryRouteOptions) {
  const secret =
    worker && agentBrokerSecretPattern.test(worker.brokerSecret)
      ? Buffer.from(worker.brokerSecret)
      : undefined;
  return async (request: IncomingMessage, response: ServerResponse) => {
    const started = performance.now();
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Length", "0");
    if (request.method !== "POST") return failPrivateRequest(response, 405);
    if (!worker || !secret) return failPrivateRequest(response, 503);
    // The final T106 check must run with the response already on the socket.
    if (response.socket !== request.socket)
      return failPrivateRequest(response, 503);

    const headers = readHistoryHeaders(request, agentHistoryPath, secret);
    if (headers.status !== 200)
      return failPrivateRequest(response, headers.status);

    const { accessToken, expiresAt, length } = headers;
    const remaining =
      Math.min(deadlineMs, agentHistoryLimits.deadlineMs) -
      (performance.now() - started);
    const untilExpiry = expiresAt - Date.now();
    if (untilExpiry <= 0) return failPrivateRequest(response, 401);
    if (remaining <= 0) return failPrivateRequest(response, 503);

    // The route owns its full deadline, including an earlier bearer expiry.
    const activity = startPrivateRequest(
      request,
      response,
      Math.min(remaining, untilExpiry),
      untilExpiry <= remaining ? 401 : 503,
    );
    request.setTimeout(agentHistoryLimits.deadlineMs);
    const input = Buffer.alloc(length);
    let output: Uint8Array | undefined;
    try {
      const status = await readHistoryBody(request, input, activity.signal);
      activity.checkDeadline();
      if (status !== 200) return failPrivateRequest(response, status);
      const selection = parseAgentHistoryRequest(input);
      input.fill(0);
      if (!selection) return failPrivateRequest(response, 400);

      const detail = await worker.read({
        selection,
        accessToken,
        signal: activity.signal,
      });
      activity.checkDeadline();
      if (Date.now() >= expiresAt) return failPrivateRequest(response, 401);
      output = encodeAgentHistoryResponse(selection, detail);
      if (!output) return failPrivateRequest(response, 503);
      activity.checkDeadline();
      if (Date.now() >= expiresAt) return failPrivateRequest(response, 401);
      if (response.destroyed || response.writableEnded) return;

      sendHistory(response, output);
      output = undefined;
    } catch (error) {
      if (response.headersSent) {
        if (!response.writableEnded) response.destroy();
        return;
      }
      if (
        Date.now() >= expiresAt ||
        error instanceof AgentHistoryAuthenticationError
      ) {
        return failPrivateRequest(response, 401);
      }
      if (error instanceof AgentHistoryAccessError && error.code === "denied")
        return failPrivateRequest(response, 403);
      failPrivateRequest(response, 503);
    } finally {
      input.fill(0);
      output?.fill(0);
    }
  };
}
