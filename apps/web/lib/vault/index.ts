import "server-only";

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
  response: Response,
  kind: ResponseKind,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (
    response.redirected ||
    (response.status >= 300 && response.status < 400)
  ) {
    throw new VaultError("invalid_response");
  }
  if (response.status !== 200) {
    throw new VaultError(
      statusErrors[response.status] ??
        (response.ok ? "invalid_response" : "unavailable"),
    );
  }

  const mime = response.headers.get("content-type")?.toLowerCase();
  const correctKind =
    mime === kind ||
    (kind === "application/json" &&
      /^application\/json\s*;\s*charset\s*=\s*(utf-8|"utf-8")$/u.test(
        mime ?? "",
      ));
  const encoding = response.headers.get("content-encoding")?.toLowerCase();
  const noStore =
    response.headers.get("cache-control")?.toLowerCase() === "no-store";
  if (
    !correctKind ||
    (encoding && encoding !== "identity") ||
    !noStore ||
    !response.body
  ) {
    throw new VaultError("invalid_response");
  }

  const limit = kind === "application/json" ? JSON_LIMIT : DOWNLOAD_LIMIT;
  const length = response.headers.get("content-length");
  if (length !== null && !/^[0-9]+$/u.test(length))
    throw new VaultError("invalid_response");
  if (length !== null && Number(length) > limit)
    throw new VaultError("too_large");

  const reader = response.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    let size = 0;
    let body = new Uint8Array(Math.min(64 * 1024, Number(length ?? limit)));
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      const nextSize = size + value.byteLength;
      if (nextSize > limit) throw new VaultError("too_large");
      if (nextSize > body.byteLength) {
        const larger = new Uint8Array(
          Math.min(limit, Math.max(nextSize, body.byteLength * 2)),
        );
        larger.set(body);
        body = larger;
      }
      body.set(value, size);
      size = nextSize;
    }
    if (length !== null && size !== Number(length))
      throw new VaultError("invalid_response");
    return body.subarray(0, size);
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

async function callVault(
  operation: VaultJsonOperation | "download",
  payload: unknown,
  payloadSchema: z.ZodObject,
  kind: ResponseKind,
): Promise<Uint8Array<ArrayBuffer>> {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function exchange() {
    const endpoint = vaultEndpoint();
    const validated = payloadSchema.strict().safeParse(payload);
    if (!validated.success) throw new VaultError("invalid_request");
    const session = await getVaultSession();
    signal.throwIfAborted();
    if (session.status !== "authorized") throw new VaultError(session.status);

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
    if (Buffer.byteLength(body) > REQUEST_LIMIT)
      throw new VaultError("too_large");

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: session.bearer,
        "Content-Type": "application/json",
        Accept: kind,
        "Accept-Encoding": "identity",
        "Cache-Control": "no-store",
      },
      body,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal,
    });
    try {
      signal.throwIfAborted();
      return await readBoundedBody(response, kind, signal);
    } catch (error) {
      void response.body?.cancel().catch(() => {});
      throw error;
    }
  }

  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new VaultError("timeout");
        reject(error);
        controller.abort(error);
      }, DEADLINE_MS);
    });
    return await Promise.race([deadline, exchange()]);
  } catch (error) {
    throw error instanceof VaultError ? error : new VaultError("unavailable");
  } finally {
    clearTimeout(timer);
  }
}

export async function vaultJson<Shape extends z.ZodRawShape>(
  operation: VaultJsonOperation,
  payload: unknown,
  payloadSchema: z.ZodObject,
  responseSchema: z.ZodObject<Shape>,
) {
  if (!jsonOperations.safeParse(operation).success)
    throw new VaultError("invalid_request");
  const bytes = await callVault(
    operation,
    payload,
    payloadSchema,
    "application/json",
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
