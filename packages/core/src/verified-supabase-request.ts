import { Buffer } from "node:buffer";
import { addAbortListener } from "node:events";
import {
  Agent as HttpAgent,
  type IncomingMessage,
  request as requestHttp,
} from "node:http";
import { Agent as HttpsAgent, request as requestHttps } from "node:https";
import { checkServerIdentity } from "node:tls";
import type { URL } from "node:url";

type RequestOptions = {
  method: string;
  headers: Headers;
  body?: string;
};

const redirects = new Set([301, 302, 303, 307, 308]);
const emptyStatuses = new Set([204, 205, 304]);

function aborted() {
  return new DOMException("Agent Supabase request aborted", "AbortError");
}

export function unavailable(signal?: AbortSignal | null) {
  return signal?.aborted
    ? aborted()
    : new TypeError("Agent Supabase request unavailable");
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

async function readResponse(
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

export function requestVerifiedSupabase(
  url: URL,
  { method, headers, body }: RequestOptions,
  signal?: AbortSignal | null,
) {
  return new Promise<Response>((resolve, reject) => {
    if (body !== undefined)
      headers.set("content-length", String(Buffer.byteLength(body)));

    const options = { method, headers: Object.fromEntries(headers) };
    // A fresh agent owns the connection and has no proxy configuration.
    const outgoing =
      url.protocol === "http:"
        ? requestHttp(url, {
            ...options,
            agent: new HttpAgent({ keepAlive: false }),
            insecureHTTPParser: false,
          })
        : requestHttps(url, {
            ...options,
            agent: new HttpsAgent({ keepAlive: false, maxCachedSessions: 0 }),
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
      void readResponse(response, signal).then(resolve, () => {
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
