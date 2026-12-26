import {
  assistantReadIntentSchema,
  createAssistantGraph,
} from "@opencharter/agent";
import {
  deriveAgentRunGrant,
  encodeAgentRequest,
  matchesAgentBinding,
  parseAgentRequest,
  type AgentAuthority,
  type AgentWireRequest,
} from "@opencharter/core";
import { isDeepStrictEqual } from "node:util";
import { createSupabaseEquityAuthorizer } from "../../equity-auth.ts";
import { createAssistantOutputHistory } from "../assistant-output/index.ts";
import {
  createInteractiveCheckpointInvoker,
  type ExclusiveRunInvocation,
} from "../checkpoints/invoke.ts";
import { createAgentInvocationGuard } from "../invocations/index.ts";
import {
  createAgentJournal,
  type AgentJournalSession,
} from "../journal/index.ts";
import {
  createWorkerFinancingDraft,
  createWorkerModelRegistry,
} from "../models/index.ts";
import { createAgentRunReaders } from "../readers/index.ts";
import { createComplianceTransport } from "../readers/compliance/transport.ts";
import { bindAgentReadSession } from "../readers/run-session.ts";
import { verifyAssistantResult } from "./verify-result.ts";

type GraphOptions = Parameters<typeof createAssistantGraph>[0];
type ReaderSelection = Parameters<GraphOptions["createReaders"]>[0];
type Registration = Readonly<{
  request: AgentWireRequest;
  originalSessionId: string;
  accessToken: string;
  complianceSelection?: GraphOptions["accepted"]["complianceSelection"];
}>;
type WorkerOptions = Parameters<typeof createAgentJournal>[0] &
  Pick<GraphOptions, "interpretFinancingOffline">;

const maxDeadlineMs = 30_000;

function denied(): never {
  throw new Error("WORKER_ASSISTANT_DENIED");
}

function unavailable(): never {
  throw new Error("WORKER_ASSISTANT_UNAVAILABLE");
}

/** The private route supplies trusted registration separately from the wire bytes. */
export function createWorkerAssistant(options: WorkerOptions) {
  const { env, companyKeys, interpretFinancingOffline } = options;
  const journal = createAgentJournal(options);
  const guard = createAgentInvocationGuard(env);
  const authorize = createSupabaseEquityAuthorizer(env, "agent");
  const transport = createComplianceTransport(env);
  if (!journal || !guard || !authorize || !transport) return null;

  return async function streamAssistant({
    bytes,
    registration,
    mode,
    cancellation,
    write,
    deadlineMs = maxDeadlineMs,
  }: {
    bytes: Uint8Array;
    registration: Registration;
    mode: "start" | "recover";
    cancellation: AbortSignal;
    write(frame: Uint8Array): void;
    deadlineMs?: number;
  }) {
    if (cancellation.aborted) return;
    if (
      (mode !== "start" && mode !== "recover") ||
      !Number.isInteger(deadlineMs) ||
      deadlineMs < 1 ||
      deadlineMs > maxDeadlineMs
    ) {
      denied();
    }
    const stopAt = performance.now() + deadlineMs;
    const signal = AbortSignal.any([
      cancellation,
      AbortSignal.timeout(deadlineMs),
    ]);
    const registeredBytes = encodeAgentRequest(registration.request);
    const request = parseAgentRequest(bytes);
    const registered = registeredBytes && parseAgentRequest(registeredBytes);
    if (
      !request ||
      !registered ||
      !isDeepStrictEqual(request, registered) ||
      registered.command.task === "compliance_close"
    ) {
      denied();
    }

    // T28 compares the saved request byte for byte. Use T39's parsed field
    // order for every invocation, including the registered request for T93.
    const canonicalBytes = encodeAgentRequest(registered);
    if (!canonicalBytes) denied();

    const { binding, command } = registered;
    const { run, runId } = binding;
    if (run.kind !== "interactive") denied();
    const originalSessionId = registration.originalSessionId;
    const complianceSelection = registration.complianceSelection && {
      ...registration.complianceSelection,
    };
    // An unset list status is omitted from the checkpoint JSON.
    if (
      complianceSelection?.kind === "list" &&
      complianceSelection.status === undefined
    ) {
      delete complianceSelection.status;
    }
    const session: AgentJournalSession = {
      run,
      runId,
      accessToken: registration.accessToken,
    };
    let history: ReturnType<typeof createAssistantOutputHistory>;
    try {
      history = createAssistantOutputHistory({
        journal,
        guard,
        session,
        originalSessionId,
        registeredRequest: registered,
      });
    } catch {
      denied();
    }

    let current: Awaited<ReturnType<NonNullable<typeof authorize>>>;
    try {
      current = await authorize(
        { company_id: run.companyId, actor_id: run.userId },
        session.accessToken,
        signal,
      );
    } catch {
      if (cancellation.aborted) return;
      unavailable();
    }
    if (cancellation.aborted) return;
    if (signal.aborted || current.status === 503) unavailable();
    if (current.status !== 200) denied();

    const member = current.grant;
    // PostgREST trims trailing zeroes. T02 binds all six fractional digits.
    const [seconds, fraction = ""] = member.membership_updated_at
      .slice(0, -6)
      .split(".");
    const authority: AgentAuthority = {
      companyId: run.companyId,
      userId: run.userId,
      access: "membership",
      membership: {
        companyId: member.company_id,
        userId: member.actor_id,
        id: member.membership_id,
        updatedAt: `${seconds}.${fraction.padEnd(6, "0")}Z`,
        role: member.role,
        workspace_scopes: member.workspace_scopes,
      },
    };
    const preflightGrant = deriveAgentRunGrant(authority, run);
    if (!preflightGrant) denied();
    const active = bindAgentReadSession(
      session,
      originalSessionId,
      preflightGrant,
      transport,
    );

    const createReaders = (selection: ReaderSelection) =>
      matchesAgentBinding(selection.binding, binding)
        ? createAgentRunReaders(env, {
            session,
            originalSessionId,
            companyKeys,
            grant: selection.grant,
            ledgerRevision: selection.ledgerRevision,
            complianceSelection: selection.complianceSelection,
          })
        : null;
    const schema = assistantReadIntentSchema(command);
    let model: GraphOptions["model"];
    try {
      if (schema) {
        model = createWorkerModelRegistry<unknown>({
          authority,
          session,
          schema,
          env,
        })?.getModel("reasoning");
        if (!model && env.LLM_ENABLED === "1") unavailable();
      }
    } catch {
      unavailable();
    }

    const interpretFinancingDraft =
      command.task === "equity_simulation"
        ? createWorkerFinancingDraft({
            authority,
            session,
            callId: binding.requestId,
            env,
          })
        : undefined;

    const graph = createAssistantGraph({
      bytes: canonicalBytes,
      accepted: { binding, command, complianceSelection },
      authority,
      createReaders,
      interpretFinancingOffline,
      interpretFinancingDraft,
      model,
      outputStore: history.outputStore,
      async checkAccess(candidate, grant, signal) {
        if (
          !matchesAgentBinding(candidate, binding) ||
          !isDeepStrictEqual(grant, preflightGrant)
        ) {
          return false;
        }
        await active.verifyUser(signal);
        await active.checkRun(signal);
        return true;
      },
      verifyResult(plan, grant, event, signal) {
        return verifyAssistantResult(plan, grant, event, signal, () =>
          createReaders({
            binding: plan.request.binding,
            grant,
            ledgerRevision:
              command.task === "equity_cap_table"
                ? command.revision
                : undefined,
            complianceSelection: plan.complianceSelection,
          }),
        );
      },
    });
    if (!graph) denied();

    const remaining = Math.floor(stopAt - performance.now());
    if (signal.aborted || remaining < 1) {
      if (cancellation.aborted) return;
      unavailable();
    }
    await graph.stream(
      async (invocation) => {
        const exclusive: ExclusiveRunInvocation<AgentJournalSession> = async (
          binding,
          signal,
          work,
        ) => {
          const { state } = await history.exclusive(
            binding,
            signal,
            async (ownership) => {
              const state = await work(ownership);
              return { state, verified: await invocation.complete(state) };
            },
            ({ verified }) => (verified ? "succeeded" : "failed"),
          );
          return state;
        };
        const invoker = createInteractiveCheckpointInvoker({
          journal,
          session,
          exclusive,
          data: invocation.data,
          inputSchema: invocation.inputSchema,
          compile: invocation.compile,
          async verifyDecision() {
            denied();
          },
        });
        if (mode === "recover") {
          await invoker.recover(invocation.signal, {
            completedStateSchema: invocation.completedStateSchema,
          });
        } else {
          await invoker.start(invocation.input, invocation.signal);
        }
      },
      cancellation,
      write,
      remaining,
    );
  };
}
