import { Buffer } from "node:buffer";
import { addAbortListener } from "node:events";
import type { IncomingMessage } from "node:http";
import { Agent, request } from "node:https";
import process from "node:process";
import { checkServerIdentity } from "node:tls";
import { hasUnsafeAgentNetworkDiagnostics } from "./agent-network-diagnostics.ts";

const supportedOptions = new Set([
  "method",
  "headers",
  "body",
  "signal",
  "cache",
  "redirect",
]);
const transportHeaders = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "expect",
  "host",
  "keep-alive",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
const requestPath = /^\/(?:auth|rest)\/v1\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/iu;
const jsonType =
  /^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/iu;
const redirects = new Set([301, 302, 303, 307, 308]);
const emptyStatuses = new Set([204, 205, 304]);

function unavailable(signal?: AbortSignal | null) {
  return signal?.aborted
    ? new DOMException("Agent Supabase request aborted", "AbortError")
    : new TypeError("Agent Supabase request unavailable");
}

function requestOptions(init: RequestInit) {
  if (
    Object.keys(init).some((name) => !supportedOptions.has(name)) ||
    (init.cache !== undefined && init.cache !== "no-store") ||
    (init.redirect !== undefined && init.redirect !== "error")
  ) {
    throw unavailable();
  }

  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  for (const [name] of headers) {
    if (transportHeaders.has(name) || name.startsWith("proxy-"))
      throw unavailable();
  }

  const body = init.body ?? undefined;
  if (method === "POST") {
    const contentType = headers.get("content-type") ?? "";
    if (typeof body !== "string" || !jsonType.test(contentType))
      throw unavailable();
    JSON.parse(body);
  } else if (method !== "GET" || body !== undefined) {
    throw unavailable();
  }

  headers.set("accept-encoding", "identity");
  headers.set("cache-control", "no-store, no-cache");
  return { method, headers, body };
}

function requireReadableReply(status: number, headers: Headers) {
  const coding = headers.get("content-encoding") ?? "identity";
  const framing = headers.get("transfer-encoding") ?? "chunked";
  if (
    redirects.has(status) ||
    coding.toLowerCase() !== "identity" ||
    framing.toLowerCase() !== "chunked"
  ) {
    throw unavailable();
  }
}

type Chunk = { done?: false; value: Uint8Array } | { done: true };

function streamBody(
  read: () => Promise<Chunk>,
  cancel: () => void,
  signal?: AbortSignal | null,
) {
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          if (signal?.aborted) throw unavailable(signal);
          const next = await read();
          if (signal?.aborted) throw unavailable(signal);
          if (next.done) controller.close();
          else controller.enqueue(next.value);
        } catch {
          cancel();
          controller.error(unavailable(signal));
        }
      },
      cancel,
    },
    { highWaterMark: 0 },
  );
}

async function readHttpsResponse(
  response: IncomingMessage,
  signal?: AbortSignal | null,
) {
  const status = response.statusCode ?? 0;
  const statusText = response.statusMessage;
  const headers = new Headers();
  for (const [name, values] of Object.entries(response.headersDistinct)) {
    for (const value of values ?? []) headers.append(name, value);
  }
  requireReadableReply(status, headers);

  const chunks = response[Symbol.asyncIterator]();
  async function read(): Promise<Chunk> {
    const next = await chunks.next();
    if (next.done && !response.complete) throw unavailable(signal);
    return next;
  }

  const options = { status, statusText, headers };
  if (emptyStatuses.has(status)) {
    if (!(await read()).done || signal?.aborted) throw unavailable(signal);
    return new Response(null, options);
  }

  function cancel() {
    response.destroy();
    void chunks.return?.().catch(() => {});
  }

  return new Response(streamBody(read, cancel, signal), options);
}

function fetchHttps(
  url: URL,
  { method, headers, body }: ReturnType<typeof requestOptions>,
  signal?: AbortSignal | null,
) {
  return new Promise<Response>((resolve, reject) => {
    if (body !== undefined)
      headers.set("content-length", String(Buffer.byteLength(body)));

    const outgoing = request(url, {
      method,
      headers: Object.fromEntries(headers),
      // Each request owns its connections and cannot resume a cached TLS session.
      agent: new Agent({ keepAlive: false, maxCachedSessions: 0 }),
      rejectUnauthorized: true,
      checkServerIdentity,
    });
    const fail = () => reject(unavailable(signal));
    // Keep the native byte limit while parsing every header entry.
    outgoing.maxHeadersCount = 0;
    outgoing.once("error", fail);
    outgoing.once("upgrade", (_response, socket) => {
      socket.destroy();
      fail();
    });
    outgoing.once("response", (response) => {
      // The socket may fail before the consumer first reads the body.
      response.on("error", () => {});
      void readHttpsResponse(response, signal).then(resolve, () => {
        response.destroy();
        fail();
      });
    });
    if (signal) {
      const subscription = addAbortListener(signal, () => {
        outgoing.destroy();
        fail();
      });
      outgoing.once("close", () => subscription[Symbol.dispose]());
    }
    outgoing.end(body);
  });
}

async function fetchLocal(
  url: URL,
  options: ReturnType<typeof requestOptions>,
  signal?: AbortSignal | null,
) {
  const response = await fetch(url, {
    ...options,
    cache: "no-store",
    redirect: "error",
    signal,
  });
  try {
    if (signal?.aborted || response.redirected) throw unavailable(signal);
    requireReadableReply(response.status, response.headers);
  } catch {
    void response.body?.cancel().catch(() => {});
    throw unavailable(signal);
  }
  if (!response.body) return response;

  const reader = response.body.getReader();
  const body = streamBody(
    () => reader.read(),
    () => void reader.cancel().catch(() => {}),
    signal,
  );
  return new Response(body, response);
}

export function createAgentSupabaseFetch(
  configuredOrigin: string,
): typeof fetch {
  const origin = URL.parse(configuredOrigin);
  if (
    !origin ||
    origin.href !== origin.origin + "/" ||
    (origin.protocol !== "https:" &&
      (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1"))
  ) {
    throw unavailable();
  }

  return async (input, init = {}) => {
    let signal: AbortSignal | null | undefined;
    try {
      if (init.signal != null && !(init.signal instanceof AbortSignal))
        throw unavailable();
      signal = init.signal;
      if (typeof input !== "string" && !(input instanceof URL))
        throw unavailable();
      const url = new URL(input);
      if (
        url.origin !== origin.origin ||
        url.href.includes("#") ||
        url.username ||
        url.password ||
        !requestPath.test(url.pathname)
      ) {
        throw unavailable();
      }

      const options = requestOptions(init);
      if (
        signal?.aborted ||
        hasUnsafeAgentNetworkDiagnostics() ||
        (url.protocol === "https:" &&
          process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
      ) {
        throw unavailable(signal);
      }

      return await (url.protocol === "https:"
        ? fetchHttps(url, options, signal)
        : fetchLocal(url, options, signal));
    } catch {
      throw unavailable(signal);
    }
  };
}
