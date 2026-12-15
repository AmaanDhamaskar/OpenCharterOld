import "server-only";

import { equityWireLimits } from "@opencharter/core";
import { PROPOSAL_JSON_MAX_BYTES } from "@opencharter/equity/server";
import { validateHeaderValue } from "node:http";
import { connect as connectTcp, isIP } from "node:net";
import { Duplex } from "node:stream";
import { connect as connectTls } from "node:tls";
import {
  privateWorkerEndpoint,
  PrivateWorkerResponseError,
} from "../private-worker";

const HEADER_LIMIT = 16 * 1024;
const holderResponseBytes = 1024 * 1024;
const headerEnd = "\r\n\r\n";
const forbiddenHeaders = new Set([
  "content-range",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
const responseHeaders = new Set([
  "cache-control",
  "connection",
  "content-encoding",
  "content-length",
  "content-type",
]);

function responseLength(block: string, bodyLimit: number): number {
  const [status, ...lines] = block.split("\r\n");
  if (!/^HTTP\/1\.1 200 [\t\x20-\x7e\x80-\xff]*$/u.test(status ?? ""))
    throw new PrivateWorkerResponseError("invalid_response");

  const headers = new Map<string, string>();
  for (const line of lines) {
    const field =
      /^([!#$%&'*+.^_`|~0-9a-z-]+):([\t\x20-\x7e\x80-\xff]*)$/iu.exec(line);
    if (!field) throw new PrivateWorkerResponseError("invalid_response");
    const [, key = "", value = ""] = field;
    const name = key.toLowerCase();
    if (forbiddenHeaders.has(name) || headers.has(name))
      throw new PrivateWorkerResponseError("invalid_response");
    if (responseHeaders.has(name))
      headers.set(name, value.replace(/^[ \t]+|[ \t]+$/gu, "").toLowerCase());
  }

  const mime = headers.get("content-type");
  const encoding = headers.get("content-encoding");
  const connection = headers.get("connection");
  const length = headers.get("content-length") ?? "";
  if (
    !/^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(utf-8|"utf-8"))?$/u.test(
      mime ?? "",
    ) ||
    headers.get("cache-control") !== "no-store" ||
    (encoding !== undefined && encoding !== "identity") ||
    (connection !== undefined && connection !== "close") ||
    !/^[0-9]+$/u.test(length) ||
    Number(length) > bodyLimit
  )
    throw new PrivateWorkerResponseError("invalid_response");
  return Number(length);
}

function connectWorkerTls(host: string, port: number) {
  const tcp = connectTcp({ host, port, allowHalfOpen: true });
  const wire = new Duplex({
    read() {
      tcp.resume();
    },
    write(chunk: Buffer, encoding, callback) {
      tcp.write(chunk, encoding, callback);
    },
    final(callback) {
      tcp.end(callback);
    },
    destroy(error, callback) {
      tcp.destroy();
      callback(error);
    },
  });
  let tcpEnded = false;
  let tlsEnded = false;

  function failWire() {
    wire.destroy(new PrivateWorkerResponseError("invalid_response"));
  }

  // Forward ciphertext with backpressure. Signal premature TCP closure as an error.
  tcp.on("data", (chunk: Buffer) => {
    if (!wire.push(chunk)) tcp.pause();
  });
  tcp.once("end", () => {
    tcpEnded = true;
    rejectBareEof();
  });
  tcp.once("error", failWire);
  tcp.once("close", () => {
    if (!tcpEnded && !tlsEnded) failWire();
  });

  function rejectBareEof() {
    if (tcpEnded && wire.readableLength === 0) {
      // Let TLS process the final queued ciphertext and deliver its readable end.
      setImmediate(() => {
        if (!tlsEnded) failWire();
      });
    }
  }

  try {
    const socket = connectTls({
      host,
      socket: wire,
      ...(isIP(host) ? {} : { servername: host }),
      rejectUnauthorized: true,
      ALPNProtocols: ["http/1.1"],
    });
    wire.on("data", rejectBareEof);
    socket.once("end", () => {
      tlsEnded = true;
      socket.end(() => socket.destroy());
    });
    socket.once("close", () => wire.destroy());
    return socket;
  } catch (error) {
    wire.destroy();
    throw error;
  }
}

export function postEquityWorker(
  endpoint: URL,
  bearer: string,
  body: Uint8Array,
  signal: AbortSignal,
) {
  return postWorker(
    "/equity",
    equityWireLimits.responseBytes,
    endpoint,
    bearer,
    body,
    signal,
  );
}

export function postScenarioSaveWorker(
  endpoint: URL,
  bearer: string,
  body: Uint8Array,
  signal: AbortSignal,
) {
  return postWorker(
    "/equity/scenarios/save",
    256,
    endpoint,
    bearer,
    body,
    signal,
  );
}

export function postHolderWorker(
  endpoint: URL,
  bearer: string,
  body: Uint8Array,
  signal: AbortSignal,
) {
  return postWorker(
    "/holder",
    holderResponseBytes,
    endpoint,
    bearer,
    body,
    signal,
  );
}

const instrumentPaths = {
  list: "/holder/instruments",
  confirm: "/holder/instruments/confirm",
} as const;

export const holderInstrumentConfirmationBytes = 394_240;

export function postHolderInstrumentWorker(
  operation: keyof typeof instrumentPaths,
  bearer: string,
  body: Uint8Array,
  signal: AbortSignal,
) {
  const path = instrumentPaths[operation];
  return postWorker(
    path,
    operation === "list"
      ? PROPOSAL_JSON_MAX_BYTES
      : holderInstrumentConfirmationBytes,
    privateWorkerEndpoint(path),
    bearer,
    body,
    signal,
  );
}

function postWorker(
  path: Parameters<typeof privateWorkerEndpoint>[0],
  bodyLimit: number,
  endpoint: URL,
  bearer: string,
  body: Uint8Array,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  signal.throwIfAborted();
  validateHeaderValue("Authorization", bearer);
  const request = [
    `POST ${path} HTTP/1.1`,
    `Host: ${endpoint.host}`,
    `Authorization: ${bearer}`,
    "Content-Type: application/json",
    `Content-Length: ${body.byteLength}`,
    "Accept: application/json",
    "Accept-Encoding: identity",
    "Cache-Control: no-store",
    "Connection: close",
    "",
    "",
  ].join("\r\n");

  return new Promise((resolve, reject) => {
    // Keep access to the entire response stream, including bytes after Content-Length.
    const useTls = endpoint.protocol === "https:";
    const host = endpoint.hostname.replace(/^\[|\]$/gu, "");
    const port = endpoint.port ? Number(endpoint.port) : useTls ? 443 : 80;
    const socket = useTls
      ? connectWorkerTls(host, port)
      : connectTcp({ host, port });
    const bytes = Buffer.alloc(HEADER_LIMIT + bodyLimit);
    let size = 0;
    let bodyStart = 0;
    let expectedSize = 0;
    let ended = false;

    function fail() {
      reject(new PrivateWorkerResponseError("invalid_response"));
      socket.destroy();
    }

    socket.once("error", fail);
    socket.once("end", () => {
      ended = true;
    });
    socket.once("close", (hadError) => {
      signal.removeEventListener("abort", fail);
      if (
        hadError ||
        signal.aborted ||
        !ended ||
        !bodyStart ||
        size !== expectedSize
      ) {
        reject(new PrivateWorkerResponseError("invalid_response"));
        return;
      }
      resolve(bytes.subarray(bodyStart, size));
    });
    socket.on("data", (chunk: Buffer) => {
      const nextSize = size + chunk.length;
      if (nextSize > bytes.length) {
        fail();
        return;
      }
      chunk.copy(bytes, size);
      const scanFrom = Math.max(0, size - headerEnd.length + 1);
      size = nextSize;
      if (!bodyStart) {
        const separator = bytes.subarray(0, size).indexOf(headerEnd, scanFrom);
        if (separator === -1 && size < HEADER_LIMIT) return;
        if (separator === -1 || separator + headerEnd.length > HEADER_LIMIT) {
          fail();
          return;
        }
        bodyStart = separator + headerEnd.length;
        try {
          expectedSize =
            bodyStart +
            responseLength(bytes.toString("latin1", 0, separator), bodyLimit);
        } catch {
          fail();
          return;
        }
      }
      if (size > expectedSize) fail();
    });
    signal.addEventListener("abort", fail, { once: true });
    socket.once(useTls ? "secureConnect" : "connect", () => {
      if (signal.aborted) return;
      socket.write(request);
      socket.write(body);
    });
  });
}
