import "server-only";

import type { AgentWireRequest } from "@opencharter/core";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Result } from "../evidence/contracts.ts";

const capacity = 64;
const ttlMs = 120_000;
const storeKey = Symbol.for("opencharter.assistant.released-results.v1");

type Entry = Readonly<{
  request: AgentWireRequest;
  result: Exclude<Result, { kind: "failure" }>;
  bearerDigest: Buffer;
  expiresAt: number;
  timer: NodeJS.Timeout;
}>;

// Node route bundles may each load their own copy of this module.
const runtime = globalThis as typeof globalThis & {
  [storeKey]?: Map<string, Entry>;
};
const entries = (runtime[storeKey] ??= new Map());

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

function remove(key: string) {
  const entry = entries.get(key);
  if (!entry) return;
  clearTimeout(entry.timer);
  entries.delete(key);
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
  if (entries.size >= capacity && !oldest.done) remove(oldest.value);
  entries.set(key, {
    request,
    result,
    bearerDigest: digest(bearer),
    expiresAt: performance.now() + ttlMs,
    timer: setTimeout(() => remove(key), ttlMs).unref(),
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
    remove(key);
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
