import "server-only";

import { agentHistoryLimits } from "@opencharter/core";
import { isDeepStrictEqual } from "node:util";
import { AgentRunError } from "../../run/transport.ts";
import { authorizeAgentHistoryRun } from "../discovery/index.ts";
import { createHistoryWorkerTransport } from "./transport.ts";

/** Return the authorized public detail for the selected interactive run. */
export async function readAgentHistoryDetail(
  input: unknown,
  cancellation: AbortSignal,
) {
  const deadline = performance.now() + agentHistoryLimits.deadlineMs;
  const timeout = AbortSignal.timeout(agentHistoryLimits.deadlineMs);
  const signal = AbortSignal.any([cancellation, timeout]);
  let expiresAt = Infinity;
  let expiry: AbortSignal | undefined;
  function check() {
    if (cancellation.aborted) throw new AgentRunError("cancelled");
    if (expiry?.aborted || Date.now() >= expiresAt)
      throw new AgentRunError("unauthenticated");
    if (timeout.aborted || performance.now() >= deadline)
      throw new AgentRunError("timeout");
  }

  try {
    check();
    const request = createHistoryWorkerTransport();
    const authority = await authorizeAgentHistoryRun(input, signal);
    const worker = authority.getWorkerInput();
    expiresAt = worker.expiresAt;
    check();

    const remaining = Math.max(0, expiresAt - Date.now());
    if (remaining <= agentHistoryLimits.deadlineMs) {
      expiry = AbortSignal.timeout(remaining);
    }
    const liveSignal = expiry ? AbortSignal.any([signal, expiry]) : signal;
    const initial = await request(worker.selection, worker.bearer, liveSignal);
    check();
    await authority.recheck(liveSignal);
    check();

    // T133 checks the live session, grant, sources and audited head together.
    // The web recheck awaited after the first observation, so read them again.
    const detail = await request(worker.selection, worker.bearer, liveSignal);
    if (!isDeepStrictEqual(initial, detail))
      throw new AgentRunError("unavailable");
    check();
    return detail;
  } catch (error) {
    check();
    if (error instanceof AgentRunError) throw error;
    throw new AgentRunError("unavailable");
  }
}
