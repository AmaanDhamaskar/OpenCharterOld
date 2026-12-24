import { END, START, StateGraph } from "@langchain/langgraph";
import {
  encodeAgentFrame,
  matchesAgentBinding,
  type AgentRunGrant,
  type AgentWireEvent,
} from "@opencharter/core";
import { isDeepStrictEqual } from "node:util";
import { createAgentInputBoundary } from "../boundary/input.ts";
import type {
  CheckpointGraph,
  JournalCheckpointSaver,
} from "../checkpoints/saver.ts";
import {
  assistantModelSources,
  assistantReadIntentSchema,
  type AssistantReadModel,
} from "./intent.ts";
import { runAssistantSkill } from "./skills/dispatch.ts";
import {
  canRunAssistantSkill,
  prepareAssistantSkill,
  type AssistantSkillPlan,
} from "./skills/plan.ts";
import { bindAssistantSkillReaders } from "./skills/readers.ts";
import {
  assistantGraphData,
  assistantGraphInputSchema,
  assistantStateSchema,
  fail,
  readAssistantOutcome,
  saveAssistantOutcome,
  type AssistantInput,
  type AssistantOutputStore,
  type AssistantState,
  type FailureCode,
  type FinalEvent,
} from "./state.ts";

const maxDeadlineMs = 30_000;
type Binding = AssistantSkillPlan["request"]["binding"];
type InvocationContext = Readonly<{
  binding: Pick<Binding, "run" | "runId">;
  signal: AbortSignal;
  verify(): Promise<void>;
}>;
type SkillDependencies = Parameters<typeof runAssistantSkill>[2];
type Options = Readonly<{
  bytes: Uint8Array;
  accepted: Parameters<typeof prepareAssistantSkill>[1];
  authority: unknown;
  checkAccess: SkillDependencies["checkAccess"];
  createReaders: Parameters<typeof bindAssistantSkillReaders>[2];
  interpretFinancingOffline?: SkillDependencies["interpretFinancingOffline"];
  model?: AssistantReadModel;
  outputStore: AssistantOutputStore;
  verifyResult(
    plan: AssistantSkillPlan,
    grant: AgentRunGrant,
    event: FinalEvent,
    signal: AbortSignal,
  ): Promise<boolean>;
}>;
type Invocation = Readonly<{
  input: AssistantInput;
  inputSchema: typeof assistantGraphInputSchema;
  data: typeof assistantGraphData;
  signal: AbortSignal;
  compile(
    saver: JournalCheckpointSaver,
    context: InvocationContext,
  ): CheckpointGraph<AssistantInput, AssistantState>;
}>;
type Progress = Extract<AgentWireEvent, { type: "progress" }>["step"];

const rejected = (code: FailureCode) =>
  ({ route: { kind: "failure", code } }) as const;

/** Bind the accepted command and a fixed grant before modelling or reading. */
export function createAssistantGraph({
  bytes,
  accepted,
  authority,
  checkAccess,
  createReaders,
  interpretFinancingOffline,
  model,
  outputStore,
  verifyResult,
}: Options) {
  const boundary = createAgentInputBoundary(authority, accepted.binding.run);
  if (!boundary || boundary.grant.kind !== "interactive") return undefined;
  const { grant } = boundary;
  const prepared = prepareAssistantSkill(bytes, accepted, grant);
  if (!prepared) return undefined;
  const plan = prepared;
  const { request, call } = plan;
  const { binding } = request;
  const intentSchema = assistantReadIntentSchema(request.command);
  const readModel = intentSchema ? model : undefined;
  const input: AssistantInput = Object.freeze({
    request: Buffer.from(bytes).toString("utf8"),
    selection: plan.complianceSelection ?? null,
    mode: readModel ? "model" : "deterministic",
  });

  function matchesInput(state: AssistantState) {
    return (
      state.request === input.request &&
      state.mode === input.mode &&
      isDeepStrictEqual(state.selection, input.selection)
    );
  }

  async function live(signal: AbortSignal, context?: InvocationContext) {
    try {
      signal.throwIfAborted();
      await context?.verify();
      const permitted = await checkAccess(binding, grant, signal);
      signal.throwIfAborted();
      return permitted === true;
    } catch {
      return false;
    }
  }

  async function verify(
    event: FinalEvent,
    signal: AbortSignal,
    context?: InvocationContext,
  ): Promise<boolean> {
    if (!(await live(signal, context))) return false;
    const permitted = await verifyResult(plan, grant, event, signal);
    return permitted === true && (await live(signal, context));
  }

  return {
    /** Execute through the owned T27 invoker and emit bounded T39 frames. */
    async stream(
      execute: (invocation: Invocation) => Promise<AssistantState>,
      cancellation: AbortSignal,
      write: (frame: Uint8Array) => void,
      deadlineMs = maxDeadlineMs,
    ): Promise<void> {
      if (cancellation.aborted) return;
      if (
        !Number.isInteger(deadlineMs) ||
        deadlineMs < 1 ||
        deadlineMs > maxDeadlineMs
      ) {
        throw new Error("ASSISTANT_INVALID_DEADLINE");
      }

      const timeout = new AbortController();
      const signal = AbortSignal.any([cancellation, timeout.signal]);
      const stopAt = performance.now() + deadlineMs;
      const timer = setTimeout(() => timeout.abort(), deadlineMs);
      let sequence = 0;
      let nextProgress = 0;
      const progressSteps = ["accepted", "working", "verifying"] as const;

      const checkDeadline = () => {
        if (performance.now() >= stopAt) timeout.abort();
        signal.throwIfAborted();
      };
      const send = (event: AgentWireEvent) => {
        const frame = encodeAgentFrame(request, sequence, event);
        if (!frame) throw new Error("ASSISTANT_INVALID_FRAME");
        write(frame);
        sequence++;
      };
      const progress = (step: Progress) => {
        checkDeadline();
        const index = progressSteps.indexOf(step);
        if (index < nextProgress) return;
        if (nextProgress === 0 && index > 0) {
          send({ type: "progress", step: "accepted" });
        }
        send({ type: "progress", step });
        nextProgress = index + 1;
      };

      const compile: Invocation["compile"] = (saver, context) => {
        const current = AbortSignal.any([signal, context.signal]);
        const bound = matchesAgentBinding(
          { ...context.binding, requestId: binding.requestId },
          binding,
        );
        const permitted = (state: AssistantState) =>
          bound && matchesInput(state) && live(current, context);
        const saveOutcome = async ({
          event,
          history,
          failedAttempt,
        }: Awaited<ReturnType<typeof runAssistantSkill>>) => ({
          outcome: await saveAssistantOutcome(
            request,
            event,
            outputStore,
            current,
            history?.gaps,
            failedAttempt,
          ),
        });

        return new StateGraph({
          state: assistantStateSchema,
          input: assistantGraphInputSchema,
        })
          .addNode("select", async (state) => {
            if (!(await permitted(state))) return rejected("denied");
            progress("accepted");
            if (readModel && intentSchema) {
              try {
                checkDeadline();
                current.throwIfAborted();
                const reply = await readModel.invoke(
                  binding.requestId,
                  assistantModelSources(plan),
                  current,
                );
                if (!(await permitted(state))) return rejected("denied");
                if (!reply.ok) return rejected("unavailable");
                if (!intentSchema.safeParse(reply.value).success) {
                  return rejected("denied");
                }
                const intent = reply.parseIntent(reply.value);
                if (
                  !intent ||
                  !canRunAssistantSkill(plan, grant, intent.call)
                ) {
                  return rejected("denied");
                }
              } catch {
                return rejected("unavailable");
              }
            }
            return { route: { kind: "dispatch" as const, call } };
          })
          .addNode("execute", async (state) => {
            const { route } = state;
            if (!(await permitted(state))) {
              return saveOutcome({ event: fail("denied") });
            }
            if (route?.kind !== "dispatch") {
              return saveOutcome({ event: fail(route?.code ?? "unavailable") });
            }
            if (!isDeepStrictEqual(route.call, call)) {
              return saveOutcome({ event: fail("denied") });
            }

            progress("working");
            let result: Awaited<ReturnType<typeof runAssistantSkill>>;
            try {
              checkDeadline();
              current.throwIfAborted();
              const readers = bindAssistantSkillReaders(
                plan,
                grant,
                createReaders,
              );
              result = await runAssistantSkill(
                plan,
                grant,
                {
                  readers,
                  checkAccess: (_binding, _grant, signal) =>
                    live(signal, context),
                  interpretFinancingOffline,
                  signal: current,
                },
                readModel ? route.call : undefined,
              );
            } catch {
              result = { event: fail("unavailable") };
            }

            // A failed or ambiguous output append leaves this step recoverable.
            return saveOutcome(result);
          })
          .addNode("verify", async (state) => {
            if (!(await permitted(state))) {
              return { verificationFailure: "denied" as const };
            }
            try {
              const event = await readAssistantOutcome(
                request,
                state.outcome,
                outputStore,
                current,
              );
              if (event.result.kind === "failure") {
                return { verificationFailure: event.result.code };
              }
              progress("verifying");
              return {
                verificationFailure: (await verify(event, current, context))
                  ? null
                  : ("denied" as const),
              };
            } catch {
              return { verificationFailure: "unavailable" as const };
            }
          })
          .addEdge(START, "select")
          .addEdge("select", "execute")
          .addEdge("execute", "verify")
          .addEdge("verify", END)
          .compile({ checkpointer: saver })
          .withConfig({ recursionLimit: 6 });
      };

      const finish = async () => {
        const state = await execute({
          data: assistantGraphData,
          input,
          inputSchema: assistantGraphInputSchema,
          compile,
          signal,
        });
        checkDeadline();
        if (!matchesInput(state)) return fail("denied");
        if (state.verificationFailure !== null) {
          return fail(state.verificationFailure ?? "unavailable");
        }
        if (!(await live(signal))) return fail("denied");
        const event = await readAssistantOutcome(
          request,
          state.outcome,
          outputStore,
          signal,
        );
        if (event.result.kind === "failure") return event;
        // T27 has confirmed durable completion. Auth and citation access may
        // have changed since the saved verification ran.
        if (!(await verify(event, signal))) return fail("denied");
        progress("verifying");
        return event;
      };

      let cancel = () => {};
      const aborted = new Promise<FinalEvent>((resolve) => {
        cancel = () => resolve(fail("timeout"));
        signal.addEventListener("abort", cancel, { once: true });
      });
      try {
        const event = await Promise.race([finish(), aborted]).catch(() =>
          fail("unavailable"),
        );
        if (!cancellation.aborted) {
          if (performance.now() >= stopAt) timeout.abort();
          send(timeout.signal.aborted ? fail("timeout") : event);
        }
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        timeout.abort();
      }
    },
  };
}
