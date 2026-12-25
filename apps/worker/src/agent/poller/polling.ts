import { setTimeout as delay } from "node:timers/promises";
import { agentJobClaimSchema } from "../invocations/index.ts";
import type { createWorkerDecisionContinuation } from "../resume/index.ts";
import type { AgentJobClaim, createAgentQueue, QueueOutcome } from "./rpc.ts";

const pollIntervalMs = 1_000;
const leaseMs = 120_000;

type Poller = {
  companyId: string;
  queue: NonNullable<ReturnType<typeof createAgentQueue>>;
  sweep(claim: AgentJobClaim, signal: AbortSignal): Promise<unknown>;
  decision: NonNullable<ReturnType<typeof createWorkerDecisionContinuation>>;
};

export async function pollAgentJob(
  { companyId, queue, sweep, decision }: Poller,
  shutdown: AbortSignal,
) {
  if (shutdown.aborted) return "cancelled";
  const started = performance.now();
  let receipt: unknown;
  try {
    receipt = await queue.claim(shutdown);
  } catch {
    return shutdown.aborted ? "cancelled" : "claim_unavailable";
  }
  if (shutdown.aborted) return "cancelled";
  if (receipt === null) return "idle";
  const parsed = agentJobClaimSchema.safeParse(receipt);
  if (!parsed.success || parsed.data.company_id !== companyId) {
    return "invalid_claim";
  }

  const claim = Object.freeze(parsed.data);
  const expires = Date.parse(claim.lease_expires_at);
  const cutoff = started + leaseMs;
  const remaining = Math.min(expires - Date.now(), cutoff - performance.now());
  if (remaining <= 0) return "cancelled";
  const lease = new AbortController();
  const timer = setTimeout(() => lease.abort(), remaining);
  const signal = AbortSignal.any([shutdown, lease.signal]);
  function check() {
    if (Date.now() >= expires || performance.now() >= cutoff) lease.abort();
    signal.throwIfAborted();
  }

  try {
    let outcome: QueueOutcome;
    try {
      check();
      switch (claim.kind) {
        case "interactive":
          // User-scoped reads require a live bearer supplied to the HTTP path.
          outcome = "fail";
          break;
        case "action_resume": {
          const { settlement } = await decision(claim, signal);
          check();
          if (settlement !== "released") return "completed";
          outcome = "retry";
          break;
        }
        case "record_integrity_sweep":
        case "compliance_sweep":
          await sweep(claim, signal);
          check();
          return "completed";
      }
    } catch {
      // A missing reply may follow atomic settlement or a committed effect.
      // Only a fresh DB claim can authorize recovery of still-due work.
      return signal.aborted ? "cancelled" : "job_unconfirmed";
    }

    try {
      check();
      const status = await queue.finish(claim, outcome, signal, check);
      check();
      return status === "queued" ? "retry_queued" : "job_failed";
    } catch {
      return signal.aborted ? "cancelled" : "settlement_unconfirmed";
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function runAgentPolling(poller: Poller, signal: AbortSignal) {
  while (!signal.aborted) {
    await pollAgentJob(poller, signal);
    await delay(pollIntervalMs, undefined, { signal }).catch(
      (error: unknown) => {
        if (!signal.aborted) throw error;
      },
    );
  }
}
