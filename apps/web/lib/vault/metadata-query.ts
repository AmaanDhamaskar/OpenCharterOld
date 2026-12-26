import "server-only";

import { supabaseConfig } from "../auth/config.ts";
import { getVaultSession } from "../auth/session.ts";
import { VaultError, type VaultRequestTransport } from "./index.ts";

const deadlineMs = 10_000;
const responseLimit = 512 * 1024;

async function readJson(
  response: Response,
  signal: AbortSignal,
): Promise<unknown> {
  const mime = response.headers.get("content-type")?.split(";")[0]?.trim();
  const length = response.headers.get("content-length");
  if (
    !response.body ||
    mime?.toLowerCase() !== "application/json" ||
    (length !== null &&
      (!/^\d+$/u.test(length) || Number(length) > responseLimit))
  ) {
    void response.body?.cancel().catch(() => {});
    throw new VaultError("invalid_response");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const parts: string[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > responseLimit) throw new VaultError("invalid_response");
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return JSON.parse(parts.join(""));
  } catch {
    void reader.cancel().catch(() => {});
    throw new VaultError("invalid_response");
  } finally {
    reader.releaseLock();
  }
}

export async function readVaultMetadata(
  makeParams: (companyId: string) => URLSearchParams,
  expectedCompanyId?: string,
  controls?: VaultRequestTransport & {
    signal: AbortSignal;
    expectedUserId: string;
    expectedBearer?: string;
  },
) {
  const { checkBeforeFetch, requestFetch } = controls ?? {};
  const controller = new AbortController();
  const signal = controls
    ? AbortSignal.any([controls.signal, controller.signal])
    : controller.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  async function exchange() {
    signal.throwIfAborted();
    const config = supabaseConfig();
    if (!config) throw new VaultError("unavailable");
    const session = await getVaultSession(
      signal,
      checkBeforeFetch,
      requestFetch,
    );
    signal.throwIfAborted();
    if (session.status !== "authorized") throw new VaultError(session.status);

    const { bearer, companyId, expiry } = session;
    if (
      (expectedCompanyId !== undefined && companyId !== expectedCompanyId) ||
      (controls && session.userId !== controls.expectedUserId) ||
      (controls?.expectedBearer !== undefined &&
        bearer !== controls.expectedBearer)
    ) {
      throw new VaultError("forbidden");
    }
    const url = new URL("/rest/v1/documents", config.url);
    url.search = makeParams(companyId).toString();
    if (expiry <= Date.now()) throw new VaultError("unauthenticated");
    checkBeforeFetch?.();
    const response = await (requestFetch ?? fetch)(url, {
      cache: "no-store",
      redirect: "error",
      headers: {
        Accept: "application/json",
        apikey: config.key,
        Authorization: bearer,
        "Cache-Control": "no-store",
        Prefer: "timezone=UTC",
      },
      signal,
    });
    if (response.status !== 200) {
      void response.body?.cancel().catch(() => {});
      if (response.status === 401) throw new VaultError("unauthenticated");
      if (response.status === 403) throw new VaultError("forbidden");
      throw new VaultError("unavailable");
    }
    const data = await readJson(response, signal);
    signal.throwIfAborted();
    if (expiry <= Date.now()) throw new VaultError("unauthenticated");
    checkBeforeFetch?.();
    return { companyId, data };
  }

  try {
    if (signal.aborted) throw new VaultError("unavailable");
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () =>
        reject(
          new VaultError(controller.signal.aborted ? "timeout" : "unavailable"),
        );
      signal.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => controller.abort(), deadlineMs);
    });
    return await Promise.race([interrupted, exchange()]);
  } catch (error) {
    throw error instanceof VaultError ? error : new VaultError("unavailable");
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}
