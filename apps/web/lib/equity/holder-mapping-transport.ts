import "server-only";

import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import type { supabaseConfig } from "../auth/config";

const messages = {
  invalid_request: "The holder mapping request is invalid.",
  unauthenticated: "Sign in to access holder mappings.",
  forbidden: "Holder mapping access was denied.",
  changed: "The holder mapping has changed. Reload before confirming again.",
  unavailable: "Holder mapping is unavailable.",
  uncertain: "The holder mapping decision remains unconfirmed.",
  cancelled: "The holder mapping request was cancelled.",
  timeout: "The holder mapping request timed out.",
} as const;

export class HolderMappingError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "HolderMappingError";
  }
}

type Connection = NonNullable<ReturnType<typeof supabaseConfig>> & {
  bearer: string;
};

const procedures = {
  read: "/rest/v1/rpc/read_holder_mapping",
  decide: "/rest/v1/rpc/record_holder_mapping_decision",
} as const;
const responseLimit = 4096;

function hasUnconfirmedTransaction(applied: string) {
  return applied.split(",").some((entry) => {
    const preference = entry.trim();
    return (
      /^tx(?:\s*[=;]|$)/iu.test(preference) &&
      !/^tx\s*=\s*(?:commit|"commit")$/iu.test(preference)
    );
  });
}

export function postHolderRpc(
  connection: Connection,
  operation: keyof typeof procedures,
  parameters: object,
  signal: AbortSignal,
  check: () => void,
) {
  return requestHolderJson(
    connection,
    new URL(procedures[operation], connection.url),
    signal,
    check,
    JSON.stringify(parameters),
  );
}

export function getHolderAudit(
  connection: Connection,
  companyId: string,
  auditId: string,
  signal: AbortSignal,
  check: () => void,
) {
  const endpoint = new URL("/rest/v1/audit_log", connection.url);
  endpoint.searchParams.set(
    "select",
    "id,company_id,action,resource_type,created_by,created_at",
  );
  endpoint.searchParams.set("company_id", `eq.${companyId}`);
  endpoint.searchParams.set("id", `eq.${auditId}`);
  endpoint.searchParams.set("resource_type", "eq.holder_mapping");
  return requestHolderJson(connection, endpoint, signal, check);
}

async function requestHolderJson(
  { key, bearer }: Connection,
  endpoint: URL,
  signal: AbortSignal,
  check: () => void,
  payload?: string,
) {
  check();
  const response = await fetch(endpoint, {
    method: payload === undefined ? "GET" : "POST",
    headers: {
      apikey: key,
      Authorization: bearer,
      Accept: "application/json",
      "Accept-Encoding": "identity",
      "Cache-Control": "no-store, no-cache",
      ...(payload === undefined
        ? { Prefer: "timezone=UTC" }
        : { "Content-Type": "application/json" }),
    },
    cache: "no-store",
    redirect: "error",
    signal,
    body: payload,
  });

  const body = response.body;
  try {
    check();
    if (response.status === 401)
      throw new HolderMappingError("unauthenticated");
    if (response.status === 403) throw new HolderMappingError("forbidden");
    const headers = response.headers;
    const mime = headers.get("content-type") ?? "";
    const length = headers.get("content-length");
    const encoding = headers.get("content-encoding") ?? "identity";
    const applied = headers.get("preference-applied") ?? "";
    const range = headers.get("content-range");
    if (
      response.status !== 200 ||
      response.redirected ||
      !body ||
      !/^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu.test(
        mime,
      ) ||
      encoding.toLowerCase() !== "identity" ||
      (range !== null && range !== "0-0/*" && range !== "0-0/1") ||
      hasUnconfirmedTransaction(applied) ||
      (length !== null &&
        (!/^[0-9]+$/u.test(length) || Number(length) > responseLimit))
    ) {
      throw new HolderMappingError("unavailable");
    }

    const reader = body.getReader();
    const bytes = new Uint8Array(responseLimit);
    const cancel = () => void reader.cancel().catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        check();
        if (done) break;
        if (size + value.byteLength > responseLimit)
          throw new HolderMappingError("unavailable");
        bytes.set(value, size);
        size += value.byteLength;
      }
    } finally {
      signal.removeEventListener("abort", cancel);
      reader.releaseLock();
    }
    if (length !== null && size !== Number(length))
      throw new HolderMappingError("unavailable");
    const decoded = decodeProposalJsonBytes(bytes.subarray(0, size));
    if (!decoded.ok) throw new HolderMappingError("unavailable");
    return decoded.value;
  } finally {
    void body?.cancel().catch(() => {});
  }
}
