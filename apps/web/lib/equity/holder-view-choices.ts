import "server-only";

import { createHash } from "node:crypto";
import type { HolderSelection } from "./holder-authority";
import {
  HolderInstrumentError,
  type listHolderInstrumentChoices,
} from "./holder-instruments";

type Discovery = Awaited<ReturnType<typeof listHolderInstrumentChoices>>;
type Workspace = {
  selection: HolderSelection;
  bearer: string;
  expiry: number;
};
type Entry = {
  expiresAt: number;
  choices: Set<string>;
  download: Discovery["download"];
  timer: NodeJS.Timeout;
};

const maxDiscoveries = 8;
const choiceLifetimeMs = 5 * 60_000;

// Page and route-handler bundles share this Node process. A restart or a
// request routed to a different process requires a fresh page load.
const processState = globalThis as typeof globalThis & {
  openCharterHolderChoices?: Map<string, Entry>;
};
const discoveries = (processState.openCharterHolderChoices ??= new Map());

function sessionKey({ selection, bearer }: Workspace) {
  return createHash("sha256")
    .update(JSON.stringify([selection, bearer]))
    .digest("hex");
}

function forget(key: string) {
  const entry = discoveries.get(key);
  if (!entry) return;
  clearTimeout(entry.timer);
  discoveries.delete(key);
}

export function rememberHolderChoices(
  workspace: Workspace,
  discovery: Discovery,
) {
  const now = Date.now();
  const expiresAt = Math.min(
    workspace.expiry,
    discovery.expiresAt,
    now + choiceLifetimeMs,
  );
  const key = sessionKey(workspace);
  forget(key);
  if (expiresAt <= now) throw new HolderInstrumentError("unauthenticated");
  if (discovery.choices.length === 0) return [];

  for (const [storedKey, entry] of discoveries) {
    if (entry.expiresAt <= now) forget(storedKey);
  }
  if (discoveries.size >= maxDiscoveries) {
    const oldest = discoveries.keys().next();
    if (!oldest.done) forget(oldest.value);
  }

  const timer = setTimeout(() => discoveries.delete(key), expiresAt - now);
  timer.unref();
  discoveries.set(key, {
    expiresAt,
    choices: new Set(discovery.choices),
    download: discovery.download,
    timer,
  });
  return discovery.choices;
}

export async function downloadHolderChoice(
  workspace: Workspace,
  choice: string,
  signal: AbortSignal,
) {
  const key = sessionKey(workspace);
  const entry = discoveries.get(key);
  if (!entry || !entry.choices.has(choice)) return null;
  const remaining = entry.expiresAt - Date.now();
  if (remaining <= 0) return null;

  signal.throwIfAborted();
  const active = AbortSignal.any([signal, AbortSignal.timeout(remaining)]);
  const bytes = await entry.download(workspace.selection, choice, active);
  if (
    active.aborted ||
    entry.expiresAt <= Date.now() ||
    discoveries.get(key) !== entry
  ) {
    bytes.fill(0);
    return null;
  }
  return bytes;
}
