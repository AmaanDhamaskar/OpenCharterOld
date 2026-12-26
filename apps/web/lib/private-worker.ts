import "server-only";

import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";

export type PrivateWorkerResponseKind =
  "application/json" | "application/octet-stream";

export class PrivateWorkerResponseError extends Error {
  readonly code: "invalid_response" | "too_large";

  constructor(code: PrivateWorkerResponseError["code"]) {
    super("The private worker returned an invalid response.");
    this.code = code;
  }
}

export function privateWorkerEndpoint(
  path:
    | "/vault"
    | "/equity"
    | "/equity/scenarios/save"
    | "/holder"
    | "/holder/instruments"
    | "/holder/instruments/confirm",
): URL {
  const origin = process.env.VAULT_WORKER_ORIGIN;
  // Constrain the raw input before URL normalizes credentials, paths or IP aliases.
  const parts = origin?.match(
    /^(https?):\/\/([a-z0-9._-]+|\[[a-f0-9:.]+\])(?::([0-9]*))?\/?$/i,
  );
  const cleartext = parts?.[1]?.toLowerCase() === "http";
  if (
    !origin ||
    !parts ||
    parts[0] !== origin ||
    (cleartext && parts[2] !== "127.0.0.1") ||
    (parts[3] === "" && (cleartext || path !== "/vault"))
  ) {
    throw new Error("The private worker origin is unavailable.");
  }
  return new URL(path, origin);
}

export function postPrivateWorker(
  endpoint: URL,
  bearer: string,
  body: string | Uint8Array,
  length: number,
  kind: PrivateWorkerResponseKind,
  signal: AbortSignal,
  checkBeforeFetch?: () => void,
): Promise<{ response: IncomingMessage }> {
  // Node's transport bypasses the framework fetch cache, including in development.
  const secure = endpoint.protocol === "https:";
  const request = secure ? requestHttps : requestHttp;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    checkBeforeFetch?.();
    const outgoing = request(
      endpoint,
      {
        method: "POST",
        agent: false,
        ...(secure && { rejectUnauthorized: true }),
        joinDuplicateHeaders: true,
        headers: {
          Authorization: bearer,
          "Content-Type": "application/json",
          "Content-Length": length,
          Accept: kind,
          "Accept-Encoding": "identity",
          "Cache-Control": "no-store",
        },
        signal,
      },
      (response) => resolve({ response }),
    );
    outgoing.once("error", reject);
    outgoing.once("upgrade", (_response, socket) => {
      socket.destroy();
      reject(new PrivateWorkerResponseError("invalid_response"));
    });
    outgoing.end(body);
  });
}

export async function readPrivateWorkerBody(
  response: IncomingMessage,
  kind: PrivateWorkerResponseKind,
  signal: AbortSignal,
  limit: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const mime = response.headers["content-type"]?.toLowerCase();
  const correctKind =
    mime === kind ||
    (kind === "application/json" &&
      /^application\/json\s*;\s*charset\s*=\s*(utf-8|"utf-8")$/u.test(
        mime ?? "",
      ));
  const encoding = response.headers["content-encoding"]?.toLowerCase();
  const transferEncoding = response.headers["transfer-encoding"]?.toLowerCase();
  const noStore =
    response.headers["cache-control"]?.toLowerCase() === "no-store";
  if (
    !correctKind ||
    (encoding && encoding !== "identity") ||
    (transferEncoding !== undefined && transferEncoding !== "chunked") ||
    !noStore
  ) {
    throw new PrivateWorkerResponseError("invalid_response");
  }

  const length = response.headers["content-length"];
  if (length !== undefined && !/^[0-9]+$/u.test(length))
    throw new PrivateWorkerResponseError("invalid_response");
  if (length !== undefined && Number(length) > limit)
    throw new PrivateWorkerResponseError("too_large");

  let size = 0;
  let body = new Uint8Array(Math.min(64 * 1024, Number(length ?? limit)));
  for await (const value of response) {
    const chunk: Buffer = value;
    signal.throwIfAborted();
    const nextSize = size + chunk.byteLength;
    if (nextSize > limit) throw new PrivateWorkerResponseError("too_large");
    if (nextSize > body.byteLength) {
      const larger = new Uint8Array(
        Math.min(limit, Math.max(nextSize, body.byteLength * 2)),
      );
      larger.set(body);
      body = larger;
    }
    body.set(chunk, size);
    size = nextSize;
  }
  signal.throwIfAborted();
  if (length !== undefined && size !== Number(length))
    throw new PrivateWorkerResponseError("invalid_response");
  return body.subarray(0, size);
}
