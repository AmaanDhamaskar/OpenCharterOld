import "server-only";

import { hasUnsafeAgentNetworkDiagnostics } from "@opencharter/core/server/agent-network-diagnostics";
import { createAgentSupabaseFetch } from "@opencharter/core/server/agent-verified-fetch";
import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { supabaseConfig } from "../../auth/config.ts";

export class AgentRunError extends Error {
  constructor(
    readonly code:
      | "invalid_request"
      | "unauthenticated"
      | "forbidden"
      | "unavailable"
      | "cancelled"
      | "timeout",
  ) {
    super(code);
    this.name = "AgentRunError";
  }
}

export function requireSafeAgentSupabaseTransport() {
  if (
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" ||
    hasUnsafeAgentNetworkDiagnostics()
  ) {
    throw new AgentRunError("unavailable");
  }
}

export function createAgentSupabaseTransport(origin = supabaseConfig()?.url) {
  requireSafeAgentSupabaseTransport();
  if (!origin) throw new AgentRunError("unavailable");
  try {
    return {
      checkBeforeFetch: requireSafeAgentSupabaseTransport,
      requestFetch: createAgentSupabaseFetch(origin),
    };
  } catch {
    throw new AgentRunError("unavailable");
  }
}

export class LostAgentRunReply extends Error {}

export type RunConnection = NonNullable<ReturnType<typeof supabaseConfig>> & {
  bearer: string;
};

export type RunActivity = {
  signal: AbortSignal;
  check: () => void;
};

const replyBytes = 4 * 1024;
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;

function invalidTransaction(preferences: string) {
  return preferences
    .split(",")
    .map((entry) => entry.trim())
    .some(
      (entry) =>
        /^tx(?:\s*[=;]|$)/iu.test(entry) &&
        !/^tx\s*=\s*(?:commit|"commit")$/iu.test(entry),
    );
}

export async function requestAgentRunJson(
  { url, key, bearer }: RunConnection,
  path: string,
  { signal, check }: RunActivity,
  payload?: string,
): Promise<unknown> {
  check();
  const { requestFetch } = createAgentSupabaseTransport(url);
  let response: Response;
  try {
    response = await requestFetch(new URL(path, url), {
      method: payload === undefined ? "GET" : "POST",
      headers: {
        apikey: key,
        Authorization: bearer,
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-store, no-cache",
        Prefer: "handling=strict, timezone=UTC",
        ...(payload === undefined
          ? {}
          : { "Content-Type": "application/json" }),
      },
      cache: "no-store",
      redirect: "error",
      signal,
      body: payload,
    });
  } catch {
    check();
    throw new LostAgentRunReply();
  }

  const body = response.body;
  try {
    check();
    if (response.status === 401) throw new AgentRunError("unauthenticated");
    if (response.status === 403) throw new AgentRunError("forbidden");

    const { headers } = response;
    const length = headers.get("content-length");
    const encoding = headers.get("content-encoding") ?? "identity";
    const range = headers.get("content-range");
    const emptyRange = range === "*/*";
    if (
      response.status !== 200 ||
      response.redirected ||
      !body ||
      !jsonType.test(headers.get("content-type") ?? "") ||
      encoding.toLowerCase() !== "identity" ||
      (range !== null &&
        !emptyRange &&
        range !== "0-0/*" &&
        range !== "0-0/1") ||
      invalidTransaction(headers.get("preference-applied") ?? "") ||
      (length !== null &&
        (!/^[0-9]+$/u.test(length) || Number(length) > replyBytes))
    ) {
      throw new AgentRunError("unavailable");
    }

    const reader = body.getReader();
    const bytes = new Uint8Array(replyBytes);
    const cancel = () => void reader.cancel().catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    let size = 0;
    try {
      for (;;) {
        check();
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch {
          check();
          throw new LostAgentRunReply();
        }
        check();
        if (chunk.done) break;
        if (size + chunk.value.byteLength > replyBytes)
          throw new AgentRunError("unavailable");
        bytes.set(chunk.value, size);
        size += chunk.value.byteLength;
      }
    } finally {
      signal.removeEventListener("abort", cancel);
      reader.releaseLock();
    }
    if (length !== null && size !== Number(length))
      throw new AgentRunError("unavailable");
    const decoded = decodeProposalJsonBytes(bytes.subarray(0, size));
    if (
      !decoded.ok ||
      (emptyRange &&
        (!Array.isArray(decoded.value) || decoded.value.length !== 0))
    ) {
      throw new AgentRunError("unavailable");
    }
    return decoded.value;
  } finally {
    void body?.cancel().catch(() => {});
  }
}
