import "server-only";

import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { fetchFromSupabase } from "../../../auth/supabase.ts";
import {
  AgentRunError,
  requireSafeAgentSupabaseTransport,
  type RunActivity,
  type RunConnection,
} from "../../run/transport.ts";
import { maxPageSize } from "./contracts.ts";

const replyBytes = 16 * 1024;
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;

function allowedPreferences(value: string | null) {
  if (value === null) return true;
  const entries = value.split(",").map((entry) => entry.trim());
  return (
    new Set(entries).size === entries.length &&
    entries.every(
      (entry) =>
        entry === "handling=strict" ||
        entry === "timezone=UTC" ||
        entry === "tx=commit",
    )
  );
}

function matchesRange(range: string | null, count: number) {
  if (range === null) return true;
  if (count === 0) return range === "*/*" || range === "*/0";
  const span = "0-" + (count - 1) + "/";
  return range === span + "*" || range === span + count;
}

export async function requestHistoryPage(
  { url, key, bearer }: RunConnection,
  { signal, check }: RunActivity,
  inputs: Record<string, string | number>,
) {
  check();
  requireSafeAgentSupabaseTransport();
  const response = await fetchFromSupabase(
    new URL("/rest/v1/rpc/list_agent_history_runs", url),
    {
      method: "POST",
      headers: {
        Authorization: bearer,
        apikey: key,
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-store, no-cache",
        "Content-Type": "application/json",
        Prefer: "handling=strict, timezone=UTC",
      },
      cache: "no-store",
      signal,
      body: JSON.stringify(inputs),
    },
  );

  const { body, headers } = response;
  try {
    check();
    if (response.status === 401) throw new AgentRunError("unauthenticated");
    if (response.status === 403) throw new AgentRunError("forbidden");

    const length = headers.get("content-length");
    if (
      response.status !== 200 ||
      response.redirected ||
      !body ||
      !jsonType.test(headers.get("content-type") ?? "") ||
      (headers.get("content-encoding") ?? "identity").toLowerCase() !==
        "identity" ||
      !allowedPreferences(headers.get("preference-applied")) ||
      (length !== null &&
        (!/^\d+$/u.test(length) || Number(length) > replyBytes))
    ) {
      throw new AgentRunError("unavailable");
    }

    const bytes = new Uint8Array(replyBytes);
    const reader = body.getReader();
    const cancel = () => void reader.cancel().catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    let size = 0;
    try {
      for (;;) {
        check();
        const chunk = await reader.read();
        check();
        if (chunk.done) break;
        if (size + chunk.value.byteLength > replyBytes)
          throw new AgentRunError("unavailable");
        bytes.set(chunk.value, size);
        size += chunk.value.byteLength;
      }
      const decoded = decodeProposalJsonBytes(bytes.subarray(0, size));
      if (
        (length !== null && Number(length) !== size) ||
        !decoded.ok ||
        !Array.isArray(decoded.value) ||
        decoded.value.length > maxPageSize ||
        !matchesRange(headers.get("content-range"), decoded.value.length)
      ) {
        throw new AgentRunError("unavailable");
      }
      return decoded.value as unknown[];
    } finally {
      signal.removeEventListener("abort", cancel);
      reader.releaseLock();
      bytes.fill(0);
    }
  } finally {
    void body?.cancel().catch(() => {});
  }
}
