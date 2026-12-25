import "server-only";

import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { fetchFromSupabase } from "../../auth/supabase.ts";
import {
  requireSafeAgentSupabaseTransport,
  type RunActivity,
  type RunConnection,
} from "../run/transport.ts";

export class LostFindingReply extends Error {}

const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;

function normalTransaction(headers: Headers) {
  const applied = headers.get("preference-applied");
  if (applied === null) return true;
  const preferences = applied.split(",").map((entry) => entry.trim());
  return (
    new Set(preferences).size === preferences.length &&
    preferences.every(
      (entry) =>
        entry === "handling=strict" ||
        entry === "timezone=UTC" ||
        entry === "tx=commit",
    )
  );
}

export async function requestFindingJson(
  { url, key, bearer }: RunConnection,
  { signal, check }: RunActivity,
  name: "list_workspace_findings" | "dismiss_workspace_finding",
  inputs: Record<string, string | number>,
) {
  const limit = name === "list_workspace_findings" ? 40 * 1024 : 4 * 1024;
  check();
  requireSafeAgentSupabaseTransport();
  const response = await fetchFromSupabase(
    new URL("/rest/v1/rpc/" + name, url),
    {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: bearer,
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
  ).catch(() => {
    check();
    throw new LostFindingReply();
  });

  const { headers, body } = response;
  try {
    check();
    const length = headers.get("content-length");
    if (
      response.status !== 200 ||
      response.redirected ||
      !body ||
      !jsonType.test(headers.get("content-type") ?? "") ||
      (headers.get("content-encoding") ?? "identity").toLowerCase() !==
        "identity" ||
      !normalTransaction(headers) ||
      (length !== null && (!/^\d+$/u.test(length) || Number(length) > limit))
    ) {
      throw new Error("unavailable");
    }

    const bytes = new Uint8Array(limit);
    const reader = body.getReader();
    const cancel = () => void reader.cancel().catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    let size = 0;
    try {
      for (;;) {
        const chunk = await reader.read().catch(() => {
          check();
          throw new LostFindingReply();
        });
        check();
        if (chunk.done) break;
        if (size + chunk.value.byteLength > limit)
          throw new Error("unavailable");
        bytes.set(chunk.value, size);
        size += chunk.value.byteLength;
      }
    } finally {
      signal.removeEventListener("abort", cancel);
      reader.releaseLock();
    }
    const decoded = decodeProposalJsonBytes(bytes.subarray(0, size));
    if (!decoded.ok || (length !== null && Number(length) !== size)) {
      throw new Error("unavailable");
    }
    return decoded.value;
  } finally {
    void body?.cancel().catch(() => {});
  }
}
