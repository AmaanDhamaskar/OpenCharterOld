import "server-only";

import type { AgentWireRequest } from "@opencharter/core";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Result } from "../evidence/contracts.ts";

const capacity = 64;
const ttlMs = 120_000;
const sweepIntervalMs = 1_000;
const storeKey = Symbol.for("opencharter.assistant.released-results.v1");

type Entry = Readonly<{
  request: AgentWireRequest;
  result: Exclude<Result, { kind: "failure" }>;
  bearerDigest: Buffer;
  expiresAt: number;
}>;

// Node route bundles may each load their own copy of this module.
const runtime = globalThis as typeof globalThis & {
  [storeKey]?: { entries: Map<string, Entry>; sweeping: boolean };
};
const store = (runtime[storeKey] ??= { entries: new Map(), sweeping: false });
const { entries } = store;

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

/** Start expiry cleanup from Node web startup, outside any request context. */
export function startAssistantReleaseExpiry() {
  if (store.sweeping) return;
  store.sweeping = true;
  setInterval(() => {
    const now = performance.now();
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= now) entries.delete(key);
    }
  }, sweepIntervalMs).unref();
}

export function createAssistantResultReference() {
  return randomBytes(32).toString("base64url");
}

export function rememberAssistantRelease(
  reference: string,
  request: AgentWireRequest,
  result: Entry["result"],
  bearer: string,
) {
  const key = digest(reference).toString("hex");
  if (entries.has(key)) throw new Error("Duplicate assistant reference");
  const oldest = entries.keys().next();
  if (entries.size >= capacity && !oldest.done) entries.delete(oldest.value);
  entries.set(key, {
    request,
    result,
    bearerDigest: digest(bearer),
    expiresAt: performance.now() + ttlMs,
  });
}

export function findAssistantRelease(
  reference: string,
  session: { companyId: string; userId: string; bearer: string },
) {
  const key = digest(reference).toString("hex");
  const entry = entries.get(key);
  if (!entry) return null;
  const isLive = () =>
    entries.get(key) === entry && performance.now() < entry.expiresAt;
  if (!isLive()) {
    entries.delete(key);
    return null;
  }
  const { run } = entry.request.binding;
  if (
    run.kind !== "interactive" ||
    session.companyId !== run.companyId ||
    session.userId !== run.userId ||
    !timingSafeEqual(digest(session.bearer), entry.bearerDigest)
  ) {
    return null;
  }
  return { request: entry.request, result: entry.result, isLive };
}
