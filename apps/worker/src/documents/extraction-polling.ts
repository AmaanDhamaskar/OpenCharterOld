import type { z } from "zod";
import type { vaultVersionReadReceiptSchema } from "./download-receipts.ts";
import type {
  ExtractionClaim,
  ExtractionCompletion,
  ExtractionFailureCode,
  ExtractionRpc,
} from "./extraction-rpc.ts";
import type {
  ServiceRpcError,
  ServiceRpcResult,
} from "./service-rpc-transport.ts";

const pollIntervalMs = 1_000;
const rpcRetryIntervalMs = 250;
const maxRpcAttempts = 3;
const leaseDurationMs = 120_000;
const leaseMarginMs = 1_000;

type ProcessingResult =
  | { ok: true; publication: ExtractionCompletion }
  | { ok: false; code: ExtractionFailureCode };

export type ExtractionProcessor = (input: {
  claim: ExtractionClaim;
  receipt: z.output<typeof vaultVersionReadReceiptSchema>;
  signal: AbortSignal;
}) => Promise<ProcessingResult>;

interface AttemptBudget {
  signal: AbortSignal;
  active(): boolean;
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

function retryable(error: ServiceRpcError): boolean {
  return error === "unavailable" || error === "serialization";
}

async function request<Data>(
  call: () => Promise<ServiceRpcResult<Data>>,
): Promise<ServiceRpcResult<Data>> {
  try {
    return await call();
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

async function retry<Data>(
  budget: AttemptBudget,
  call: () => Promise<ServiceRpcResult<Data>>,
): Promise<ServiceRpcResult<Data> | undefined> {
  for (let attempt = 1; budget.active(); attempt++) {
    const result = await request(call);
    if (!budget.active()) return;
    if (result.ok || !retryable(result.error) || attempt === maxRpcAttempts)
      return result;
    await wait(rpcRetryIntervalMs, budget.signal);
  }
}

function freezePublication(input: ExtractionCompletion): ExtractionCompletion {
  return Object.freeze({
    ...input,
    p_text_envelope: Object.freeze({ ...input.p_text_envelope }),
    p_suggestions_envelope: Object.freeze({ ...input.p_suggestions_envelope }),
    p_pdf_envelope:
      input.p_pdf_envelope === null
        ? null
        : Object.freeze({ ...input.p_pdf_envelope }),
  });
}

async function settleAttempt(
  rpc: ExtractionRpc,
  process: ExtractionProcessor,
  claim: ExtractionClaim,
  budget: AttemptBudget,
): Promise<void> {
  const { signal, active } = budget;
  const fail = (code: ExtractionFailureCode) =>
    retry(budget, () => rpc.fail(claim, code, signal, active));
  const original = await retry(budget, () =>
    rpc.readOriginal(claim, signal, active),
  );
  if (!original || !budget.active()) return;
  if (!original.ok) {
    if (retryable(original.error)) await fail("processing_failed");
    return;
  }

  let result: ProcessingResult;
  try {
    // Drain the callback even after abort so the next claim cannot overlap it.
    result = await process({ claim, receipt: original.data, signal });
  } catch {
    result = { ok: false, code: "processing_failed" };
  }
  if (!budget.active()) return;
  if (!result.ok) {
    await fail(result.code);
    return;
  }

  // A lost completion response may follow a commit. Replay this snapshot only.
  const publication = freezePublication(result.publication);
  await retry(budget, () => rpc.complete(claim, publication, signal, active));
}

async function runAttempt(
  rpc: ExtractionRpc,
  process: ExtractionProcessor,
  claim: ExtractionClaim,
  claimStartedAt: number,
  shutdown: AbortSignal,
): Promise<void> {
  const now = performance.now();
  const wallDeadline = Date.parse(claim.lease_expires_at) - leaseMarginMs;
  // The server grants a lease during the request. Count from before sending it.
  const remaining = Math.min(
    wallDeadline - Date.now(),
    claimStartedAt + leaseDurationMs - leaseMarginMs - now,
  );
  if (!Number.isFinite(remaining) || remaining <= 0 || shutdown.aborted) return;

  const deadline = now + remaining;
  const controller = new AbortController();
  const signal = AbortSignal.any([shutdown, controller.signal]);
  const budget: AttemptBudget = {
    signal,
    active() {
      if (performance.now() >= deadline || Date.now() >= wallDeadline)
        controller.abort();
      return !signal.aborted;
    },
  };
  const timer = setTimeout(() => controller.abort(), remaining);
  try {
    await settleAttempt(rpc, process, claim, budget);
  } finally {
    clearTimeout(timer);
  }
}

export async function runExtractionPolling(
  rpc: ExtractionRpc,
  process: ExtractionProcessor,
  shutdown: AbortSignal,
): Promise<void> {
  while (!shutdown.aborted) {
    const claimStartedAt = performance.now();
    const result = await request(() => rpc.claim(shutdown));
    if (result.ok && result.data !== null)
      await runAttempt(rpc, process, result.data, claimStartedAt, shutdown);
    await wait(pollIntervalMs, shutdown);
  }
}
