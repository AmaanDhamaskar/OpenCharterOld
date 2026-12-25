import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Command, Run } from "./evidence/contracts.ts";
import { AgentRunError } from "./run/index.ts";

export type ClosureCommand = Extract<Command, { task: "compliance_close" }>;

export function closureAuthority(run: Run, bearer: string) {
  return { run, sessionDigest: digest(bearer) };
}

export type ClosureSelectionAuthority = ReturnType<typeof closureAuthority>;

const lifetimeMs = 60_000;
const capacity = 64;
const storeKey = Symbol.for("opencharter.assistant.closure-confirmations.v1");

type Entry = {
  command: ClosureCommand;
  authority: ClosureSelectionAuthority;
  expiresAt: number;
  timer: ReturnType<typeof setTimeout>;
};

// Next can load the proposal page and agent route in separate bundles.
const runtime = globalThis as typeof globalThis & {
  [storeKey]?: Map<string, Entry>;
};
const entries = (runtime[storeKey] ??= new Map());

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function forget(key: string) {
  clearTimeout(entries.get(key)?.timer);
  entries.delete(key);
}

export function rememberClosureConfirmation(
  command: ClosureCommand,
  authority: ClosureSelectionAuthority,
) {
  const reference = randomUUID();
  const key = digest(reference);
  if (entries.has(key)) throw new AgentRunError("unavailable");
  const oldest = entries.keys().next();
  if (entries.size >= capacity && !oldest.done) forget(oldest.value);
  entries.set(key, {
    command: structuredClone(command),
    authority: structuredClone(authority),
    expiresAt: performance.now() + lifetimeMs,
    timer: setTimeout(() => entries.delete(key), lifetimeMs).unref(),
  });
  return reference;
}

export function consumeClosureConfirmation(
  reference: string | undefined,
  command: ClosureCommand,
  authority: ClosureSelectionAuthority,
) {
  if (!reference) throw new AgentRunError("forbidden");
  const key = digest(reference);
  const entry = entries.get(key);
  if (!entry) throw new AgentRunError("forbidden");
  if (performance.now() >= entry.expiresAt) {
    forget(key);
    throw new AgentRunError("forbidden");
  }
  if (
    !isDeepStrictEqual(entry.authority, authority) ||
    !isDeepStrictEqual(entry.command, command)
  ) {
    throw new AgentRunError("forbidden");
  }
  forget(key);
}
