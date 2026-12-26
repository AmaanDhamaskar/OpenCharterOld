import "server-only";

import {
  agentWireLimits,
  encodeAgentRequest,
  type AgentWireRequest,
} from "@opencharter/core";
import { hasUnsafeAgentNetworkDiagnostics } from "@opencharter/core/server/agent-network-diagnostics";
import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { checkServerIdentity } from "node:tls";
import { z } from "zod";
import { privateWorkerEndpoint } from "../private-worker.ts";
import { id, type ComplianceSelection } from "./evidence/contracts.ts";
import {
  AgentRunError,
  openAgentRunSession,
  withAgentRunDeadline,
} from "./run/index.ts";

const mediaType = "application/x-ndjson";
const streamType =
  /^application\/x-ndjson(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const maxExpiry = Math.floor(Number.MAX_SAFE_INTEGER / 1000);
const claimsSchema = z.object({
  sub: id,
  session_id: id,
  exp: z.int().positive().max(maxExpiry),
  role: z.literal("authenticated"),
  is_anonymous: z.literal(false),
});
const bearerPattern =
  /^Bearer [A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+(?![\s\S])/u;
const secretPattern = /^[A-Za-z0-9_-]{32,128}(?![\s\S])/u;

export function verifyAgentBrokerSession(
  { binding: { run } }: AgentWireRequest,
  bearer: string,
  expiresAt: number,
  signal: AbortSignal,
) {
  return withAgentRunDeadline(signal, async (activity) => {
    const verified = await openAgentRunSession(activity);
    if (verified.companyId !== run.companyId || verified.userId !== run.userId)
      throw new AgentRunError("forbidden");
    if (
      verified.bearer !== bearer ||
      verified.expiry !== expiresAt ||
      expiresAt <= Date.now() ||
      bearer.length > 8192 + "Bearer ".length
    ) {
      throw new AgentRunError("unauthenticated");
    }

    // Supabase has verified this exact bearer. Read its initiating session ID.
    try {
      const payload = bearerPattern.exec(bearer)?.[1];
      if (!payload) throw new Error();
      const bytes = Buffer.from(payload, "base64url");
      const json: unknown = JSON.parse(decoder.decode(bytes));
      const claims = claimsSchema.parse(json);
      if (claims.sub === run.userId && claims.exp * 1000 === expiresAt)
        return claims.session_id;
    } catch {
      // Auth claims and parser diagnostics stay on the server.
    }
    throw new AgentRunError("unauthenticated");
  });
}

function responseBody(response: IncomingMessage, signal: AbortSignal) {
  const header = (name: string) => response.headersDistinct[name]?.join(",");
  const length = header("content-length");
  const transfer = header("transfer-encoding");
  const limit = agentWireLimits.streamBytes;
  const validLength = length !== undefined && /^\d+$/u.test(length);
  if (response.statusCode === 401 || response.statusCode === 403)
    throw new AgentRunError("forbidden");
  if (
    response.statusCode !== 200 ||
    response.httpVersion !== "1.1" ||
    !streamType.test(header("content-type") ?? "") ||
    (header("content-encoding") ?? "identity").toLowerCase() !== "identity" ||
    header("cache-control")?.toLowerCase() !== "no-store" ||
    header("content-range") !== undefined ||
    header("trailer") !== undefined ||
    (length === undefined
      ? transfer?.toLowerCase() !== "chunked"
      : transfer !== undefined || !validLength || Number(length) > limit)
  ) {
    throw new AgentRunError("unavailable");
  }

  const chunks = response[Symbol.asyncIterator]();
  let size = 0;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          signal.throwIfAborted();
          const { done, value } = await chunks.next();
          signal.throwIfAborted();
          if (done) {
            if (
              !response.complete ||
              response.rawTrailers.length !== 0 ||
              (length !== undefined && size !== Number(length))
            ) {
              throw new Error();
            }
            controller.close();
            return;
          }
          const bytes: Buffer = value;
          size += bytes.byteLength;
          if (size > limit) throw new Error();
          controller.enqueue(bytes);
        } catch {
          response.destroy();
          controller.error(new AgentRunError("unavailable"));
        }
      },
      cancel() {
        response.destroy();
        void chunks.return?.().catch(() => {});
      },
    },
    { highWaterMark: 0 },
  );
}

export function createAgentWorkerTransport() {
  if (hasUnsafeAgentNetworkDiagnostics())
    throw new AgentRunError("unavailable");

  const secret = process.env.WORKER_SECRET;
  if (!secret || !secretPattern.test(secret))
    throw new AgentRunError("unavailable");

  // Reuse the deployment-controlled private origin validation.
  const endpoint = new URL("/agent/run", privateWorkerEndpoint("/vault"));
  const https = endpoint.protocol === "https:";
  const send = https ? requestHttps : requestHttp;
  return (
    request: AgentWireRequest,
    bearer: string,
    sessionId: string,
    selection: ComplianceSelection | undefined,
    signal: AbortSignal,
  ) => {
    signal.throwIfAborted();
    const body = encodeAgentRequest(request);
    if (!body) throw new AgentRunError("invalid_request");

    return new Promise<ReadableStream<Uint8Array>>((resolve, reject) => {
      const fail = () => reject(new AgentRunError("unavailable"));
      if (hasUnsafeAgentNetworkDiagnostics()) return fail();

      const outgoing = send(endpoint, {
        method: "POST",
        agent: false,
        ...(https && { rejectUnauthorized: true, checkServerIdentity }),
        signal,
        headers: {
          Authorization: bearer,
          "Content-Type": "application/json",
          "Content-Length": body.byteLength,
          Accept: mediaType,
          "Accept-Encoding": "identity",
          "Cache-Control": "no-store",
          "X-OpenCharter-Worker-Secret": secret,
          "X-OpenCharter-Agent-Session": sessionId,
          "X-OpenCharter-Agent-Mode": "start",
          ...(selection && {
            "X-OpenCharter-Agent-Selection": JSON.stringify(selection),
          }),
        },
      });
      outgoing.once("response", (response) => {
        // A socket may fail before the downstream reader first pulls.
        response.on("error", () => {});
        try {
          signal.throwIfAborted();
          resolve(responseBody(response, signal));
        } catch (error) {
          response.destroy();
          reject(error);
        }
      });
      outgoing.once("error", fail);
      outgoing.once("upgrade", (_response, socket) => {
        socket.destroy();
        fail();
      });
      outgoing.end(body);
    });
  };
}
