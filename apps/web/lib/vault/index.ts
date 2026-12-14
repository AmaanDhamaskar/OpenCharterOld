import "server-only";

import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { z } from "zod";
import { getVaultSession } from "../auth/session";

const REQUEST_LIMIT = 12 * 1024 * 1024;
const JSON_LIMIT = 12 * 1024 * 1024;
const DOWNLOAD_LIMIT = 8 * 1024 * 1024;
const DEADLINE_MS = 30_000;

const jsonOperations = z.enum([
  "upload",
  "editMetadata",
  "review",
  "decide",
  "search",
]);
type VaultJsonOperation = z.infer<typeof jsonOperations>;
type ResponseKind = "application/json" | "application/octet-stream";
type VaultRequestControls = {
  signal: AbortSignal;
  expectedCompanyId: string;
  expectedUserId: string;
};

const errorMessages = {
  unavailable: "The vault is unavailable.",
  invalid_request: "The vault request is invalid.",
  unauthenticated: "Sign in to access the vault.",
  forbidden: "Vault access was denied.",
  not_found: "The vault item is unavailable.",
  unsupported_operation: "The vault operation is unavailable.",
  conflict: "The vault item has changed.",
  too_large: "The vault size limit was exceeded.",
  unsupported_format: "The vault file format is unsupported.",
  invalid_response: "The vault returned an invalid response.",
  timeout: "The vault request timed out.",
} as const;

export type VaultErrorCode = keyof typeof errorMessages;

export class VaultError extends Error {
  constructor(readonly code: VaultErrorCode) {
    super(errorMessages[code]);
    this.name = "VaultError";
  }
}

const statusErrors: Partial<Record<number, VaultErrorCode>> = {
  400: "invalid_request",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  405: "unsupported_operation",
  409: "conflict",
  413: "too_large",
  415: "unsupported_format",
  503: "unavailable",
};

function vaultEndpoint(): URL {
  const origin = process.env.VAULT_WORKER_ORIGIN;
  // Constrain the raw input before URL normalizes credentials, paths or IP aliases.
  const parts = origin?.match(/^(https?):\/\/([a-z0-9.[\]:_-]+)\/?$/i);
  if (
    !origin ||
    !parts ||
    (parts[1]?.toLowerCase() === "http" &&
      !/^127\.0\.0\.1(?::[0-9]+)?$/u.test(parts[2] ?? ""))
  ) {
    throw new VaultError("unavailable");
  }
  return new URL("/vault", origin);
}

async function readBoundedBody(
  response: IncomingMessage,
  kind: ResponseKind,
  signal: AbortSignal,
  oversizedResponse: "too_large" | "invalid_response",
): Promise<Uint8Array<ArrayBuffer>> {
  const status = response.statusCode ?? 0;
  if (status >= 300 && status < 400) {
    throw new VaultError("invalid_response");
  }
  if (status !== 200) {
    throw new VaultError(
      statusErrors[status] ??
        (status >= 200 && status < 300 ? "invalid_response" : "unavailable"),
    );
  }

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
    throw new VaultError("invalid_response");
  }

  const limit = kind === "application/json" ? JSON_LIMIT : DOWNLOAD_LIMIT;
  const length = response.headers["content-length"];
  if (length !== undefined && !/^[0-9]+$/u.test(length))
    throw new VaultError("invalid_response");
  if (length !== undefined && Number(length) > limit)
    throw new VaultError(oversizedResponse);

  let size = 0;
  let body = new Uint8Array(Math.min(64 * 1024, Number(length ?? limit)));
  for await (const value of response) {
    const chunk: Buffer = value;
    signal.throwIfAborted();
    const nextSize = size + chunk.byteLength;
    if (nextSize > limit) throw new VaultError(oversizedResponse);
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
    throw new VaultError("invalid_response");
  return body.subarray(0, size);
}

async function callVault(
  operation: VaultJsonOperation | "download",
  payload: unknown,
  payloadSchema: z.ZodObject,
  kind: ResponseKind,
  controls?: VaultRequestControls,
): Promise<Uint8Array<ArrayBuffer>> {
  const controller = new AbortController();
  const signal = controls
    ? AbortSignal.any([controls.signal, controller.signal])
    : controller.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  async function exchange() {
    signal.throwIfAborted();
    const endpoint = vaultEndpoint();
    const validated = payloadSchema.strict().safeParse(payload);
    if (!validated.success) throw new VaultError("invalid_request");
    const session = await getVaultSession(signal);
    signal.throwIfAborted();
    if (session.status !== "authorized") throw new VaultError(session.status);
    if (
      controls &&
      (session.companyId !== controls.expectedCompanyId ||
        session.userId !== controls.expectedUserId)
    ) {
      throw new VaultError("forbidden");
    }

    let body: string;
    try {
      body = JSON.stringify({
        companyId: session.companyId,
        userId: session.userId,
        operation,
        payload: validated.data,
      });
    } catch {
      throw new VaultError("invalid_request");
    }
    const length = Buffer.byteLength(body);
    if (length > REQUEST_LIMIT) throw new VaultError("too_large");

    // Node's transport bypasses the framework fetch cache, including in development.
    const request = endpoint.protocol === "https:" ? requestHttps : requestHttp;
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      signal.throwIfAborted();
      if (session.expiry <= Date.now()) throw new VaultError("unauthenticated");
      const outgoing = request(
        endpoint,
        {
          method: "POST",
          agent: false,
          joinDuplicateHeaders: true,
          headers: {
            Authorization: session.bearer,
            "Content-Type": "application/json",
            "Content-Length": length,
            Accept: kind,
            "Accept-Encoding": "identity",
            "Cache-Control": "no-store",
          },
          signal,
        },
        resolve,
      );
      outgoing.once("error", reject);
      outgoing.once("upgrade", (_response, socket) => {
        socket.destroy();
        reject(new VaultError("invalid_response"));
      });
      outgoing.end(body);
    });
    try {
      signal.throwIfAborted();
      // An upload may have committed before its success response exceeded the limit.
      const oversizedResponse =
        operation === "upload" ? "invalid_response" : "too_large";
      return await readBoundedBody(response, kind, signal, oversizedResponse);
    } catch (error) {
      response.destroy();
      throw error;
    }
  }

  try {
    if (signal.aborted) throw new VaultError("unavailable");
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () =>
        reject(
          new VaultError(controller.signal.aborted ? "timeout" : "unavailable"),
        );
      signal.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => controller.abort(), DEADLINE_MS);
    });
    return await Promise.race([interrupted, exchange()]);
  } catch (error) {
    throw error instanceof VaultError ? error : new VaultError("unavailable");
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export async function vaultJson<Shape extends z.ZodRawShape>(
  operation: VaultJsonOperation,
  payload: unknown,
  payloadSchema: z.ZodObject,
  responseSchema: z.ZodObject<Shape>,
  controls?: VaultRequestControls,
) {
  if (!jsonOperations.safeParse(operation).success)
    throw new VaultError("invalid_request");
  const bytes = await callVault(
    operation,
    payload,
    payloadSchema,
    "application/json",
    controls,
  );
  try {
    const json: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
    );
    return responseSchema.strict().parse(json);
  } catch {
    throw new VaultError("invalid_response");
  }
}

export function vaultDownload(payload: unknown, payloadSchema: z.ZodObject) {
  return callVault(
    "download",
    payload,
    payloadSchema,
    "application/octet-stream",
  );
}
