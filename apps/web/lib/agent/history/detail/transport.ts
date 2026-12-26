import "server-only";

import {
  agentHistoryLimits,
  agentHistoryPath,
  encodeAgentHistoryRequest,
  parseAgentHistoryResponse,
  type AgentHistoryRequest,
} from "@opencharter/core";
import { hasUnsafeAgentNetworkDiagnostics } from "@opencharter/core/server/agent-network-diagnostics";
import { validateHeaderName, validateHeaderValue } from "node:http";
import { createConnection, isIP, type Socket } from "node:net";
import { connect } from "node:tls";
import { privateWorkerEndpoint } from "../../../private-worker.ts";
import { AgentRunError } from "../../run/transport.ts";

const mediaType = "application/json; charset=utf-8";
const secretPattern = /^[A-Za-z0-9_-]{32,128}(?![\s\S])/u;
const bearerPattern =
  /^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?![\s\S])/u;
const maxHeaderBytes = 16 * 1024;
const headerEnd = "\r\n\r\n";
const forbiddenHeaders = [
  "content-encoding",
  "content-range",
  "transfer-encoding",
  "trailer",
  "cookie",
  "set-cookie",
  "upgrade",
];

function readLength(bytes: Buffer) {
  const [status, ...lines] = bytes.toString("latin1").split("\r\n");
  const code = /^HTTP\/1\.1 (\d{3}) [\t -~\u0080-\u00ff]*$/u.exec(status)?.[1];
  const headers = new Map<string, string>();
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon < 1) throw new AgentRunError("unavailable");
    const name = line.slice(0, colon).toLowerCase();
    const value = line.slice(colon + 1).replace(/^[ \t]+|[ \t]+$/gu, "");
    validateHeaderName(name);
    validateHeaderValue(name, value);
    const previous = headers.get(name);
    headers.set(name, previous === undefined ? value : previous + "," + value);
  }

  const length = headers.get("content-length") ?? "";
  if (
    headers.get("cache-control")?.toLowerCase() !== "no-store" ||
    forbiddenHeaders.some((name) => headers.has(name)) ||
    !/^\d+$/u.test(length)
  ) {
    throw new AgentRunError("unavailable");
  }

  const size = Number(length);
  if ((code === "401" || code === "403") && size === 0) return 0;
  if (
    code !== "200" ||
    headers.get("content-type") !== mediaType ||
    headers.get("x-content-type-options")?.toLowerCase() !== "nosniff" ||
    size < 1 ||
    size > agentHistoryLimits.responseBytes
  ) {
    throw new AgentRunError("unavailable");
  }
  return size;
}

async function readDetail(
  socket: Socket,
  selection: AgentHistoryRequest,
  signal: AbortSignal,
) {
  const header = Buffer.alloc(maxHeaderBytes);
  let headerSize = 0;
  let body: Buffer | undefined;
  let bodySize = 0;
  try {
    for await (const value of socket) {
      const chunk: Buffer = value;
      try {
        signal.throwIfAborted();
        let offset = 0;
        if (!body) {
          const copied = chunk.copy(header, headerSize);
          const end = header
            .subarray(0, headerSize + copied)
            .indexOf(headerEnd, Math.max(0, headerSize - headerEnd.length + 1));
          if (end === -1) {
            headerSize += copied;
            if (headerSize === header.length)
              throw new AgentRunError("unavailable");
            continue;
          }
          body = Buffer.alloc(readLength(header.subarray(0, end)));
          offset = end + headerEnd.length - headerSize;
          header.fill(0);
        }
        const count = chunk.byteLength - offset;
        if (bodySize + count > body.byteLength)
          throw new AgentRunError("unavailable");
        chunk.copy(body, bodySize, offset);
        bodySize += count;
      } finally {
        chunk.fill(0);
      }
    }
    signal.throwIfAborted();
    if (!socket.readableEnded || !body || bodySize !== body.byteLength)
      throw new AgentRunError("unavailable");
    // Only a validated 401 or 403 can declare an empty body.
    if (body.byteLength === 0) throw new AgentRunError("forbidden");
    const detail = parseAgentHistoryResponse(body, selection);
    if (!detail) throw new AgentRunError("unavailable");
    return detail;
  } finally {
    header.fill(0);
    body?.fill(0);
  }
}

function connectToWorker(endpoint: URL) {
  const host = endpoint.hostname.replace(/^\[|\]$/gu, "");
  if (endpoint.protocol === "http:") {
    return createConnection({ host, port: Number(endpoint.port || 80) });
  }
  return connect({
    host,
    port: Number(endpoint.port || 443),
    ...(isIP(host) ? {} : { servername: host }),
    ALPNProtocols: ["http/1.1"],
    rejectUnauthorized: true,
  });
}

export function createHistoryWorkerTransport() {
  const secret = process.env.WORKER_SECRET;
  if (
    hasUnsafeAgentNetworkDiagnostics() ||
    process.env.WEB_AGENT_HISTORY_ENABLED !== "1" ||
    !secret ||
    !secretPattern.test(secret)
  ) {
    throw new AgentRunError("unavailable");
  }

  const endpoint = new URL(agentHistoryPath, privateWorkerEndpoint("/vault"));
  return async (
    selection: AgentHistoryRequest,
    bearer: string,
    signal: AbortSignal,
  ) => {
    signal.throwIfAborted();
    if (
      bearer.length > agentHistoryLimits.bearerUnits + "Bearer ".length ||
      !bearerPattern.test(bearer)
    ) {
      throw new AgentRunError("unauthenticated");
    }

    const body = encodeAgentHistoryRequest(selection);
    if (!body) throw new AgentRunError("invalid_request");
    const header = Buffer.from(
      [
        "POST " + agentHistoryPath + " HTTP/1.1",
        "Host: " + endpoint.host,
        "Authorization: " + bearer,
        "X-OpenCharter-Worker-Secret: " + secret,
        "Content-Type: " + mediaType,
        "Content-Length: " + body.byteLength,
        "Accept: " + mediaType,
        "Accept-Encoding: identity",
        "Cache-Control: no-store",
        "Connection: close",
        "",
        "",
      ].join("\r\n"),
      "ascii",
    );

    try {
      if (hasUnsafeAgentNetworkDiagnostics())
        throw new AgentRunError("unavailable");

      // A dedicated connection lets us verify peer EOF even after Content-Length.
      const socket = connectToWorker(endpoint);
      const cancel = () => socket.destroy();
      signal.addEventListener("abort", cancel, { once: true });
      try {
        socket.write(header);
        socket.write(body);
        return await readDetail(socket, selection, signal);
      } finally {
        signal.removeEventListener("abort", cancel);
        socket.destroy();
      }
    } finally {
      header.fill(0);
      body.fill(0);
    }
  };
}
