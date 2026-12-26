import "server-only";

import { readAgentStream } from "@opencharter/core";
import { authorizeAssistantSelection } from "../agent/evidence/index";
import { utcMicros } from "../agent/evidence/contracts";
import { AgentRunError } from "../agent/run/index.ts";
import { createAgentSupabaseTransport } from "../agent/run/transport.ts";
import {
  createAgentWorkerTransport,
  verifyAgentBrokerSession,
} from "../agent/transport";
import { interpretFinancingQuestion } from "./simulator-question";
import {
  recheckSimulatorSession,
  simulatorSessionFingerprint,
  type SimulatorBinding,
} from "./simulator-session";

const denied = { status: "denied" } as const;
const agentUnavailable = { status: "agent_unavailable" } as const;

export async function proposeFinancingInputs(
  input: unknown,
  useAgent: boolean,
  binding: SimulatorBinding,
  signal: AbortSignal,
) {
  if (typeof input !== "string") return { status: "unsupported" } as const;
  const offline = await interpretFinancingQuestion(input);
  if (!useAgent || offline.status === "unsupported") return offline;

  try {
    signal.throwIfAborted();
    const dispatch = createAgentWorkerTransport();
    const transport = createAgentSupabaseTransport();
    const verified = await authorizeAssistantSelection(
      {
        workspace: "equity",
        command: { task: "equity_simulation", question: input.trim() },
      },
      signal,
    );
    const registration = await verified.register();
    const request = registration.request;
    const { run } = request.binding;
    const { selection } = binding;
    const bearer = registration.getBearer();
    if (
      simulatorSessionFingerprint(bearer) !== binding.sessionFingerprint ||
      run.companyId !== selection.companyId ||
      run.userId !== selection.userId ||
      run.membershipId !== selection.membershipId ||
      utcMicros(run.membershipUpdatedAt) !==
        utcMicros(selection.membershipUpdatedAt)
    ) {
      return denied;
    }

    const verifyEvidence = verified.bindRegistration(request, bearer);
    const sessionId = await verifyAgentBrokerSession(
      request,
      bearer,
      registration.expiresAt,
      signal,
    );
    if (registration.getBearer() !== bearer) return denied;

    const upstream = await dispatch(
      request,
      bearer,
      sessionId,
      undefined,
      signal,
    );
    for await (const event of readAgentStream(upstream, request, signal)) {
      if (event.type !== "final") continue;
      const { result } = event;
      if (result.kind === "failure" && result.code === "denied") return denied;
      if (result.kind !== "financing_draft") return agentUnavailable;
      if (!(await verifyEvidence(result, signal))) return denied;
      await registration.recheck(request, signal);
      if (registration.getBearer() !== bearer) return denied;
      if (!(await recheckSimulatorSession(binding, signal, transport)).ok)
        return denied;
      signal.throwIfAborted();

      // T115 checked each field against the offline grammar. Return those
      // deterministic terms and leave confirmation and arithmetic to T134.
      return offline;
    }
  } catch (error) {
    if (
      error instanceof AgentRunError &&
      (error.code === "forbidden" || error.code === "unauthenticated")
    ) {
      return denied;
    }
    // Provider, stream and authorization diagnostics stay on the server.
  }
  return agentUnavailable;
}
