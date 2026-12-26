import "server-only";

import { z } from "zod";
import { getVaultSession } from "../auth/session.ts";
import {
  postPrivateWorker,
  privateWorkerEndpoint,
  PrivateWorkerResponseError,
  readPrivateWorkerBody,
  type PrivateWorkerResponseKind,
} from "../private-worker.ts";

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
export type VaultRequestTransport = Readonly<{
  checkBeforeFetch?: () => void;
  requestFetch?: typeof fetch;
}>;

type VaultRequestControls = VaultRequestTransport & {
  signal: AbortSignal;
  expectedCompanyId: string;
  expectedUserId: string;
  expectedBearer?: string;
};

type VaultDownloadControls = VaultRequestControls & { expectedBearer: string };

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
  readonly code: VaultErrorCode;

  constructor(code: VaultErrorCode) {
    super(errorMessages[code]);
    this.code = code;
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

async function callVault(
  operation: VaultJsonOperation | "download",
  payload: unknown,
  payloadSchema: z.ZodObject,
  kind: PrivateWorkerResponseKind,
  controls?: VaultRequestControls,
): Promise<Uint8Array<ArrayBuffer>> {
  const { checkBeforeFetch, requestFetch } = controls ?? {};
  const controller = new AbortController();
  const signal = controls
    ? AbortSignal.any([controls.signal, controller.signal])
    : controller.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  async function exchange() {
    signal.throwIfAborted();
    const endpoint = privateWorkerEndpoint("/vault");
    const validated = payloadSchema.strict().safeParse(payload);
    if (!validated.success) throw new VaultError("invalid_request");
    const session = await getVaultSession(
      signal,
      checkBeforeFetch,
      requestFetch,
    );
    signal.throwIfAborted();
    if (session.status !== "authorized") throw new VaultError(session.status);
    if (
      controls &&
      (session.companyId !== controls.expectedCompanyId ||
        session.userId !== controls.expectedUserId)
    ) {
      throw new VaultError("forbidden");
    }

    if (
      controls?.expectedBearer !== undefined &&
      session.bearer !== controls.expectedBearer
    ) {
      throw new VaultError("unauthenticated");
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

    signal.throwIfAborted();
    if (session.expiry <= Date.now()) throw new VaultError("unauthenticated");
    const { response } = await postPrivateWorker(
      endpoint,
      session.bearer,
      body,
      length,
      kind,
      signal,
      checkBeforeFetch,
    );
    try {
      signal.throwIfAborted();
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        throw new VaultError("invalid_response");
      }
      if (status !== 200) {
        throw new VaultError(
          statusErrors[status] ??
            (status >= 200 && status < 300
              ? "invalid_response"
              : "unavailable"),
        );
      }
      const limit = kind === "application/json" ? JSON_LIMIT : DOWNLOAD_LIMIT;
      const bytes = await readPrivateWorkerBody(response, kind, signal, limit);
      checkBeforeFetch?.();
      return bytes;
    } catch (error) {
      response.destroy();
      if (error instanceof PrivateWorkerResponseError) {
        // An upload may have committed before its success response exceeded the limit.
        throw new VaultError(
          operation === "upload" ? "invalid_response" : error.code,
        );
      }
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
    if (error instanceof VaultError) throw error;
    if (error instanceof PrivateWorkerResponseError)
      throw new VaultError(error.code);
    throw new VaultError("unavailable");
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

export function vaultDownload(
  payload: unknown,
  payloadSchema: z.ZodObject,
  controls?: VaultDownloadControls,
) {
  return callVault(
    "download",
    payload,
    payloadSchema,
    "application/octet-stream",
    controls,
  );
}
