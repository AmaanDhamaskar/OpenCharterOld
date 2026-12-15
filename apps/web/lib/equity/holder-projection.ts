import "server-only";

import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { z } from "zod";
import { privateWorkerEndpoint } from "../private-worker";
import {
  readHolderBinding,
  requireOriginalHolderSession,
  verifyHolderSession,
} from "./holder-authority";
import { HolderMappingError } from "./holder-mapping-transport";
import {
  holderProjectionInput,
  holderProjectionResponse,
} from "./holder-projection-input";
import { postHolderWorker } from "./transport";

const deadlineMs = 30_000;
const messages = {
  invalid_request: "The holder positions request is invalid.",
  unauthenticated: "Sign in to access holder positions.",
  forbidden: "Holder positions access was denied.",
  unavailable: "Holder positions are unavailable.",
  cancelled: "The holder positions request was cancelled.",
  timeout: "The holder positions request timed out.",
} as const;

export class HolderProjectionError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "HolderProjectionError";
  }
}

type Selection = z.infer<typeof holderProjectionInput>;

/** Read positions for the selected workspace's current signed-in holder. */
export async function readHolderProjection(
  input: unknown,
  cancellation?: AbortSignal,
) {
  const deadline = performance.now() + deadlineMs;
  const timeout = new AbortController();
  const signal = cancellation
    ? AbortSignal.any([cancellation, timeout.signal])
    : timeout.signal;
  const timer = setTimeout(() => timeout.abort(), deadlineMs);
  let onAbort: (() => void) | undefined;
  const check = () => {
    if (performance.now() >= deadline) timeout.abort();
    signal.throwIfAborted();
  };
  const activity = { signal, check };

  async function read(selection: Selection) {
    const endpoint = privateWorkerEndpoint("/holder");
    const original = await verifyHolderSession(selection, activity);
    const before = await readHolderBinding(selection, original, activity);
    const body = Buffer.from(JSON.stringify(selection));
    check();
    const bytes = await postHolderWorker(
      endpoint,
      original.bearer,
      body,
      signal,
    );
    check();

    const decoded = decodeProposalJsonBytes(bytes);
    if (!decoded.ok) throw new HolderProjectionError("unavailable");
    const parsed = holderProjectionResponse.safeParse(decoded.value);
    if (!parsed.success) throw new HolderProjectionError("unavailable");
    const { mappingId, stakeholderId, asOf } = parsed.data;
    if (
      mappingId !== before.mapping_id ||
      stakeholderId !== before.stakeholder_id ||
      asOf !== selection.as_of
    ) {
      throw new HolderProjectionError("unavailable");
    }

    const current = await verifyHolderSession(selection, activity);
    requireOriginalHolderSession(original, current);
    const after = await readHolderBinding(selection, current, activity);
    if (
      mappingId !== after.mapping_id ||
      stakeholderId !== after.stakeholder_id
    ) {
      throw new HolderProjectionError("forbidden");
    }

    const { stock, awards, pendingDeliveries, warrants, convertibles } =
      parsed.data;
    return { asOf, stock, awards, pendingDeliveries, warrants, convertibles };
  }

  try {
    check();
    const parsed = holderProjectionInput.safeParse(input);
    if (!parsed.success) throw new HolderProjectionError("invalid_request");
    check();
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new Error());
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const result = await Promise.race([interrupted, read(parsed.data)]);
    check();
    return result;
  } catch (error) {
    if (timeout.signal.aborted || performance.now() >= deadline)
      throw new HolderProjectionError("timeout");
    if (cancellation?.aborted) throw new HolderProjectionError("cancelled");
    if (error instanceof HolderProjectionError) throw error;
    if (
      error instanceof HolderMappingError &&
      (error.code === "unauthenticated" || error.code === "forbidden")
    ) {
      throw new HolderProjectionError(error.code);
    }
    throw new HolderProjectionError("unavailable");
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}
