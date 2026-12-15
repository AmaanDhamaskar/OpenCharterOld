import "server-only";

import {
  equityCommandSchema,
  equityWireLimits,
  getEquityPermissions,
  matchesEquityResponse,
  parseEquityCommand,
  parseEquityResponse,
  type EquityCommand,
  type EquityResponse,
} from "@opencharter/core";
import { createHash } from "node:crypto";
import { z } from "zod";
import { getEquityWorkerSession } from "../auth/session";
import { privateWorkerEndpoint } from "../private-worker";
import { postEquityWorker } from "./transport";

const DEADLINE_MS = 30_000;

const membershipSchema = z.object({
  id: z.guid(),
  company_id: z.guid(),
  user_id: z.guid(),
  updated_at: z.string(),
  role: z.unknown(),
  workspace_scopes: z.unknown(),
});

const messages = {
  unavailable: "Equity is unavailable.",
  invalid_request: "The Equity command is invalid.",
  unauthenticated: "Sign in to access Equity.",
  forbidden: "Equity access was denied.",
  timeout: "The Equity request timed out before dispatch.",
  cancelled: "The Equity request was cancelled before dispatch.",
  uncertain:
    "The Equity result is unconfirmed. Check the authoritative record.",
} as const;

export class EquityWorkerError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "EquityWorkerError";
  }
}

/** Compare two verified sessions without exporting their bearer or fingerprint. */
export class EquitySessionBinding {
  readonly #fingerprint: string;
  readonly #expiry: number;

  constructor(bearer: string, expiry: number) {
    this.#fingerprint = createHash("sha256").update(bearer).digest("hex");
    this.#expiry = expiry;
  }

  matches(other: EquitySessionBinding) {
    return (
      this.#fingerprint === other.#fingerprint && this.#expiry === other.#expiry
    );
  }
}

async function verifyEquityAuthority(
  command: EquityCommand,
  signal: AbortSignal,
  checkActive: () => void,
) {
  const session = await getEquityWorkerSession(signal, checkActive);
  checkActive();
  if (session.status !== "authorized")
    throw new EquityWorkerError(session.status);

  const { verified, companyId, bearer } = session;
  if (command.actor_id !== verified.user.id || command.company_id !== companyId)
    throw new EquityWorkerError("forbidden");

  const query = verified.client
    .from("memberships")
    .select("id, company_id, user_id, updated_at, role, workspace_scopes")
    .eq("company_id", companyId)
    .eq("user_id", verified.user.id)
    .maybeSingle();
  query.setHeader("Authorization", bearer);
  const { data, error } = await query;
  signal.throwIfAborted();
  if (error) throw new EquityWorkerError("unavailable");

  const membership = membershipSchema.safeParse(data);
  if (
    !membership.success ||
    membership.data.company_id !== companyId ||
    membership.data.user_id !== verified.user.id ||
    membership.data.id !== command.membership_id ||
    membership.data.updated_at !== command.membership_updated_at
  )
    throw new EquityWorkerError("forbidden");

  const { role, workspace_scopes } = membership.data;
  const permissions = getEquityPermissions({ role, workspace_scopes });
  const allowed =
    command.command === "execute_approved"
      ? permissions.canApproveLedgerChange
      : permissions.canProposeLedgerChange;
  if (!allowed) throw new EquityWorkerError("forbidden");
  return session;
}

export async function sendEquityCommand(
  input: EquityCommand,
  cancellation?: AbortSignal,
  readSession?: EquitySessionBinding,
): Promise<EquityResponse> {
  const deadline = performance.now() + DEADLINE_MS;
  const deadlineController = new AbortController();
  const signal = cancellation
    ? AbortSignal.any([cancellation, deadlineController.signal])
    : deadlineController.signal;
  let dispatched = false;
  let onAbort: (() => void) | undefined;

  function checkActive() {
    if (performance.now() >= deadline) deadlineController.abort();
    signal.throwIfAborted();
  }

  async function exchange() {
    checkActive();
    const endpoint = privateWorkerEndpoint("/equity");
    const validated = equityCommandSchema.safeParse(input);
    if (!validated.success) throw new EquityWorkerError("invalid_request");

    const json = JSON.stringify(validated.data);
    const length = Buffer.byteLength(json);
    if (length > equityWireLimits.commandBytes)
      throw new EquityWorkerError("invalid_request");
    const body = Buffer.from(json);
    const command = await parseEquityCommand(body);
    checkActive();
    if (!command) throw new EquityWorkerError("invalid_request");

    const { bearer, expiry } = await verifyEquityAuthority(
      command,
      signal,
      checkActive,
    );
    checkActive();
    if (
      expiry <= Date.now() ||
      (readSession &&
        !new EquitySessionBinding(bearer, expiry).matches(readSession))
    ) {
      throw new EquityWorkerError("unauthenticated");
    }

    dispatched = true;
    const bytes = await postEquityWorker(endpoint, bearer, body, signal);
    checkActive();
    const receipt = parseEquityResponse(bytes);
    checkActive();
    if (!receipt || !matchesEquityResponse(receipt, command))
      throw new EquityWorkerError("uncertain");
    return receipt;
  }

  const timer = setTimeout(() => deadlineController.abort(), DEADLINE_MS);
  try {
    checkActive();
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new Error());
      signal.addEventListener("abort", onAbort, { once: true });
    });
    return await Promise.race([interrupted, exchange()]);
  } catch (error) {
    // A transport failure after dispatch cannot establish whether a write occurred.
    if (dispatched) throw new EquityWorkerError("uncertain");
    if (deadlineController.signal.aborted || performance.now() >= deadline)
      throw new EquityWorkerError("timeout");
    if (cancellation?.aborted) throw new EquityWorkerError("cancelled");
    if (error instanceof EquityWorkerError) throw error;
    throw new EquityWorkerError("unavailable");
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}
