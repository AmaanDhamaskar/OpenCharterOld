import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";

export const vaultDeadlineMs = 25_000;
const requestLimit = 12 * 1024 * 1024;
const jsonResponseLimit = 12 * 1024 * 1024;
const downloadLimit = 8 * 1024 * 1024;
const jsonType =
  /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;
const jsonObject = z.custom<Record<string, unknown>>(
  (value) =>
    typeof value === "object" && value !== null && !Array.isArray(value),
);
const operationSchema = z.enum([
  "upload",
  "download",
  "editMetadata",
  "review",
  "decide",
  "search",
]);
const envelope = z.strictObject({
  companyId: z.guid().toLowerCase(),
  userId: z.guid().toLowerCase(),
  operation: operationSchema,
  payload: jsonObject,
});

export type VaultIdentity = Readonly<{
  companyId: string;
  userId: string;
  accessToken: string;
}>;
export type VaultAuthorizer = (
  claimed: VaultIdentity,
  signal: AbortSignal,
) => Promise<
  { status: 200; identity: VaultIdentity } | { status: 401 | 403 | 503 }
>;

const failureStatuses = [400, 401, 403, 404, 405, 409, 413, 415, 503] as const;
type FailureStatus = (typeof failureStatuses)[number];
export type VaultResult =
  | { status: 200; body: Record<string, unknown> | Uint8Array }
  | { status: FailureStatus };
type VaultHandler = (
  payload: Record<string, unknown>,
  identity: VaultIdentity,
  signal: AbortSignal,
) => Promise<VaultResult>;

export function defineVaultHandler<Shape extends z.ZodRawShape>(
  schema: z.ZodObject<Shape>,
  run: (
    payload: z.output<z.ZodObject<Shape>>,
    identity: VaultIdentity,
    signal: AbortSignal,
  ) => Promise<VaultResult>,
): VaultHandler {
  const strictSchema = schema.strict();
  return async (payload, identity, signal) => {
    const result = strictSchema.safeParse(payload);
    signal.throwIfAborted();
    return result.success
      ? run(result.data, identity, signal)
      : { status: 400 };
  };
}

export type VaultRouteOptions = {
  authorize?: VaultAuthorizer | null;
  handlers?: Partial<Record<z.infer<typeof operationSchema>, VaultHandler>>;
  deadlineMs?: number;
};

function fail(response: ServerResponse, status: FailureStatus) {
  if (response.destroyed || response.writableEnded) return;
  response
    .writeHead(status, {
      Connection: "close",
      ...(status === 405 ? { Allow: "POST" } : {}),
    })
    .end();
}

async function readRequest(request: IncomingMessage) {
  let bytes = Buffer.alloc(0);
  let size = 0;
  // Keep the socket available for the 413 response when a chunk crosses the limit.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const data: Buffer = chunk;
    const nextSize = size + data.byteLength;
    if (nextSize > requestLimit) return { status: 413 } as const;
    if (nextSize > bytes.byteLength) {
      const larger = Buffer.alloc(
        Math.min(requestLimit, Math.max(nextSize, bytes.byteLength * 2)),
      );
      bytes.copy(larger, 0, 0, size);
      bytes = larger;
    }
    data.copy(bytes, size);
    size = nextSize;
  }
  if (request.rawTrailers.length > 0) return { status: 400 } as const;
  let json: unknown;
  try {
    json = JSON.parse(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        bytes.subarray(0, size),
      ),
    );
  } catch {
    return { status: 400 } as const;
  }
  const parsed = envelope.safeParse(json);
  return parsed.success
    ? ({ status: 200, data: parsed.data } as const)
    : ({ status: 400 } as const);
}

function sendResult(
  response: ServerResponse,
  result: VaultResult,
  download: boolean,
) {
  if (result.status !== 200) {
    return fail(
      response,
      failureStatuses.includes(result.status) ? result.status : 503,
    );
  }

  if (download) {
    if (!(result.body instanceof Uint8Array)) return fail(response, 503);
    const length = result.body.byteLength;
    if (length > downloadLimit) return fail(response, 413);
    response
      .writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": length,
      })
      .end(result.body);
    return;
  }

  if (
    result.body instanceof Uint8Array ||
    !jsonObject.safeParse(result.body).success
  )
    return fail(response, 503);
  const body = JSON.stringify(result.body);
  if (!body?.startsWith("{")) return fail(response, 503);
  const length = Buffer.byteLength(body);
  if (length > jsonResponseLimit) return fail(response, 413);
  response
    .writeHead(200, {
      "Content-Type": "application/json",
      "Content-Length": length,
    })
    .end(body);
}

export function createVaultRoute({
  authorize,
  handlers,
  deadlineMs = vaultDeadlineMs,
}: VaultRouteOptions) {
  return async (request: IncomingMessage, response: ServerResponse) => {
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
        fail(response, 503);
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
    if (request.method !== "POST") return fail(response, 405);
    const headers = request.headersDistinct;
    if (
      request.url !== "/vault" ||
      headers.cookie ||
      headers.expect ||
      headers.trailer
    )
      return fail(response, 400);

    const authorization = headers.authorization;
    const token =
      authorization?.length === 1 &&
      /^Bearer +([a-z0-9._~+/-]+=*)$/i.exec(authorization[0])?.[1];
    if (!token) return fail(response, 401);

    if (
      headers["content-type"]?.length !== 1 ||
      !jsonType.test(headers["content-type"][0]) ||
      (headers["content-encoding"] &&
        !/^identity$/i.test(headers["content-encoding"].join(","))) ||
      (headers["transfer-encoding"] &&
        !/^chunked$/i.test(headers["transfer-encoding"].join(",")))
    ) {
      return fail(response, 415);
    }

    if (Number(request.headers["content-length"]) > requestLimit)
      return fail(response, 413);
    if (!authorize) return fail(response, 503);

    try {
      const body = await readRequest(request);
      signal.throwIfAborted();
      if (body.status !== 200) return fail(response, body.status);

      const { companyId, userId, operation, payload } = body.data;
      const authorizationResult = await authorize(
        { companyId, userId, accessToken: token },
        signal,
      );
      signal.throwIfAborted();
      if (authorizationResult.status !== 200)
        return fail(response, authorizationResult.status);

      const handler = handlers?.[operation];
      if (!handler) return fail(response, 503);
      const result = await handler(
        payload,
        authorizationResult.identity,
        signal,
      );
      signal.throwIfAborted();
      sendResult(response, result, operation === "download");
    } catch {
      fail(response, 503);
    }
  };
}
