import type { IncomingMessage, ServerResponse } from "node:http";

export const privateRequestDeadlineMs = 25_000;
const privateFailureStatuses = [
  400, 401, 403, 404, 405, 409, 413, 415, 503,
] as const;
export type PrivateFailureStatus = (typeof privateFailureStatuses)[number];

const jsonType =
  /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;

export function failPrivateRequest(
  response: ServerResponse,
  status: PrivateFailureStatus,
) {
  if (response.destroyed || response.writableEnded) return;
  response
    .writeHead(privateFailureStatuses.includes(status) ? status : 503, {
      Connection: "close",
      ...(status === 405 ? { Allow: "POST" } : {}),
    })
    .end();
}

export function readPrivateRequestHeaders(
  request: IncomingMessage,
  path: string,
  limit: number,
) {
  if (request.method !== "POST") return { status: 405 } as const;
  const headers = request.headersDistinct;
  if (
    request.url !== path ||
    headers.cookie ||
    headers.expect ||
    headers.trailer
  )
    return { status: 400 } as const;

  const authorization = headers.authorization;
  const token =
    authorization?.length === 1 &&
    /^Bearer +([a-z0-9._~+/-]+=*)$/i.exec(authorization[0])?.[1];
  if (!token) return { status: 401 } as const;

  if (
    headers["content-type"]?.length !== 1 ||
    !jsonType.test(headers["content-type"][0]) ||
    (headers["content-encoding"] &&
      !/^identity$/i.test(headers["content-encoding"].join(","))) ||
    (headers["transfer-encoding"] &&
      !/^chunked$/i.test(headers["transfer-encoding"].join(",")))
  ) {
    return { status: 415 } as const;
  }

  if (Number(request.headers["content-length"]) > limit)
    return { status: 413 } as const;
  return { status: 200, token } as const;
}

export async function readPrivateRequestBody(
  request: IncomingMessage,
  limit: number,
) {
  let bytes = Buffer.alloc(0);
  let size = 0;
  // Keep the socket available for the 413 response when a chunk crosses the limit.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const data: Buffer = chunk;
    const nextSize = size + data.byteLength;
    if (nextSize > limit) return { status: 413 } as const;
    if (nextSize > bytes.byteLength) {
      const larger = Buffer.alloc(
        Math.min(limit, Math.max(nextSize, bytes.byteLength * 2)),
      );
      bytes.copy(larger, 0, 0, size);
      bytes = larger;
    }
    data.copy(bytes, size);
    size = nextSize;
  }
  if (request.rawTrailers.length > 0) return { status: 400 } as const;
  return { status: 200, bytes: bytes.subarray(0, size) } as const;
}

export function startPrivateRequest(
  request: IncomingMessage,
  response: ServerResponse,
  deadlineMs: number,
  timeoutStatus: PrivateFailureStatus = 503,
) {
  const deadline = performance.now() + deadlineMs;
  const controller = new AbortController();
  const { signal } = controller;
  const timeout = setTimeout(() => {
    if (response.writableFinished || response.destroyed) return;
    controller.abort();

    const terminateWrite = () => {
      if (response.writableFinished || response.destroyed) return;
      // A pipelined response can be queued before Node assigns it a socket.
      if (!response.socket) request.socket.destroy();
      response.destroy();
    };
    if (response.headersSent) {
      terminateWrite();
    } else {
      failPrivateRequest(response, timeoutStatus);
      // Give the empty error a turn to flush and close any blocked write.
      setImmediate(terminateWrite);
    }
  }, deadlineMs);
  const onFinish = () => {
    clearTimeout(timeout);
    response.off("close", onClose);
  };
  const onClose = () => {
    clearTimeout(timeout);
    response.off("finish", onFinish);
    controller.abort();
  };
  response.once("finish", onFinish);
  response.once("close", onClose);
  response.setHeader("Cache-Control", "no-store");
  return {
    signal,
    checkDeadline() {
      if (performance.now() >= deadline) controller.abort();
      signal.throwIfAborted();
    },
  };
}
