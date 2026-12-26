import { reviewRequestSchema } from "@opencharter/core";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  failPrivateRequest,
  privateRequestDeadlineMs,
  readPrivateRequestBody,
  readPrivateRequestHeaders,
  startPrivateRequest,
  type PrivateFailureStatus,
} from "./private-http.ts";

const requestLimit = 12 * 1024 * 1024;
const jsonResponseLimit = 12 * 1024 * 1024;
const downloadLimit = 8 * 1024 * 1024;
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
export const reviewPayloadSchema = reviewRequestSchema
  .extend({
    currentOnly: z.literal(true).optional(),
  })
  .strict();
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

export type VaultResult =
  | { status: 200; body: Record<string, unknown> | Uint8Array }
  | { status: PrivateFailureStatus };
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
  authorizeCurrentReview?: VaultAuthorizer | null;
  handlers?: Partial<Record<z.infer<typeof operationSchema>, VaultHandler>>;
  deadlineMs?: number;
};

async function readRequest(request: IncomingMessage) {
  const body = await readPrivateRequestBody(request, requestLimit);
  if (body.status !== 200) return body;
  let json: unknown;
  try {
    json = JSON.parse(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        body.bytes,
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
    return failPrivateRequest(response, result.status);
  }

  if (download) {
    if (!(result.body instanceof Uint8Array))
      return failPrivateRequest(response, 503);
    const length = result.body.byteLength;
    if (length > downloadLimit) return failPrivateRequest(response, 413);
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
    return failPrivateRequest(response, 503);
  const body = JSON.stringify(result.body);
  if (!body?.startsWith("{")) return failPrivateRequest(response, 503);
  const length = Buffer.byteLength(body);
  if (length > jsonResponseLimit) return failPrivateRequest(response, 413);
  response
    .writeHead(200, {
      "Content-Type": "application/json",
      "Content-Length": length,
    })
    .end(body);
}

export function createVaultRoute({
  authorize,
  authorizeCurrentReview,
  handlers,
  deadlineMs = privateRequestDeadlineMs,
}: VaultRouteOptions) {
  return async (request: IncomingMessage, response: ServerResponse) => {
    const { signal } = startPrivateRequest(request, response, deadlineMs);
    const headers = readPrivateRequestHeaders(request, "/vault", requestLimit);
    if (headers.status !== 200)
      return failPrivateRequest(response, headers.status);
    if (!authorize && !authorizeCurrentReview)
      return failPrivateRequest(response, 503);

    try {
      const body = await readRequest(request);
      signal.throwIfAborted();
      if (body.status !== 200) return failPrivateRequest(response, body.status);

      const { companyId, userId, operation, payload } = body.data;
      const currentOnly = Object.hasOwn(payload, "currentOnly");
      if (
        currentOnly &&
        (operation !== "review" ||
          !reviewPayloadSchema.safeParse(payload).success)
      )
        return failPrivateRequest(response, 400);

      const verify = currentOnly ? authorizeCurrentReview : authorize;
      if (!verify) return failPrivateRequest(response, 503);
      const authorizationResult = await verify(
        { companyId, userId, accessToken: headers.token },
        signal,
      );
      signal.throwIfAborted();
      if (authorizationResult.status !== 200)
        return failPrivateRequest(response, authorizationResult.status);

      const handler = handlers?.[operation];
      if (!handler) return failPrivateRequest(response, 503);
      const result = await handler(
        payload,
        authorizationResult.identity,
        signal,
      );
      signal.throwIfAborted();
      sendResult(response, result, operation === "download");
    } catch {
      failPrivateRequest(response, 503);
    }
  };
}
