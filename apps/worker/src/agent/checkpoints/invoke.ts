import {
  type CheckpointGraph,
  type GraphData,
  JournalCheckpointSaver,
  runWithAgentPrivacy,
} from "@opencharter/agent";
import type { z } from "zod";
import type { AgentJournalSession } from "../journal/index.ts";
import { sessionSchema } from "../journal/schema.ts";
import { createInteractiveCheckpointJournal } from "./index.ts";

type InteractiveJournal = Parameters<
  typeof createInteractiveCheckpointJournal
>[0];

export type RunInvocationOwnership = Readonly<{
  signal: AbortSignal;
  verify(signal: AbortSignal): Promise<void>;
}>;

// The implementation holds one committed owner per company and run until work
// settles, even when different sessions or jobs compete for that run.
export type ExclusiveRunInvocation<Binding> = <Result>(
  binding: Binding,
  signal: AbortSignal,
  work: (ownership: RunInvocationOwnership) => Promise<Result>,
) => Promise<Result>;

type RunBinding = Readonly<{
  run: Readonly<AgentJournalSession["run"]>;
  runId: string;
}>;
type InteractiveBinding = RunBinding &
  Readonly<Pick<AgentJournalSession, "accessToken">>;

type InvocationContext = Readonly<{
  binding: RunBinding;
  signal: AbortSignal;
  verify(): Promise<void>;
}>;

export type CheckpointPauseAddress = Readonly<{
  checkpointId: string;
  taskId: string;
  interruptId: string;
}>;

type CheckpointPause = CheckpointPauseAddress & Readonly<{ value: unknown }>;

type InvocationOptions<Input, Output> = {
  journal: InteractiveJournal;
  session: AgentJournalSession;
  exclusive: ExclusiveRunInvocation<InteractiveBinding>;
  data: GraphData;
  inputSchema: z.ZodType<Input>;
  compile(
    saver: JournalCheckpointSaver,
    context: InvocationContext,
  ): CheckpointGraph<Input, Output>;
  verifyDecision(
    pause: CheckpointPause,
    context: InvocationContext,
  ): Promise<unknown>;
};

function invalid(): never {
  throw new Error("AGENT_CHECKPOINT_INVOCATION_INVALID");
}

type Snapshot = Awaited<
  ReturnType<CheckpointGraph<unknown, unknown>["getState"]>
>;

function findPause(snapshot: Snapshot): CheckpointPause | undefined {
  const checkpointId: unknown = snapshot.config.configurable?.checkpoint_id;
  let pause: CheckpointPause | undefined;
  for (const task of snapshot.tasks) {
    for (const { id, value } of task.interrupts) {
      if (pause || typeof checkpointId !== "string" || typeof id !== "string") {
        invalid();
      }
      pause = Object.freeze({
        checkpointId,
        taskId: task.id,
        interruptId: id,
        value,
      });
    }
  }
  return pause;
}

export function createInteractiveCheckpointInvoker<
  Input extends Record<string, unknown>,
  Output,
>({
  journal,
  session,
  exclusive,
  data,
  inputSchema,
  compile,
  verifyDecision,
}: InvocationOptions<Input, Output>) {
  const parsed = sessionSchema.safeParse(session);
  if (!parsed.success || parsed.data.run.kind !== "interactive") invalid();

  const run = Object.freeze(parsed.data.run);
  const binding = Object.freeze({ run, runId: parsed.data.runId });
  const ownerBinding = Object.freeze({
    ...binding,
    accessToken: parsed.data.accessToken,
  });

  function owned<Result>(
    callerSignal: AbortSignal,
    work: (ops: {
      graph: CheckpointGraph<Input, Output>;
      saver: JournalCheckpointSaver;
      readState(): Promise<Snapshot>;
      context: InvocationContext;
    }) => Promise<Result>,
  ) {
    return exclusive(ownerBinding, callerSignal, async (ownership) => {
      const signal = AbortSignal.any([callerSignal, ownership.signal]);
      const checkCancellation = () => {
        if (signal.aborted)
          throw new Error("AGENT_CHECKPOINT_INVOCATION_CANCELLED");
      };
      const verify = async () => {
        checkCancellation();
        await ownership.verify(signal);
        checkCancellation();
      };
      const verified = async <Value>(operation: () => Promise<Value>) => {
        await verify();
        const result = await operation();
        await verify();
        return result;
      };

      await verify();
      const context = Object.freeze({ binding, signal, verify });
      const storage = createInteractiveCheckpointJournal(
        journal,
        ownerBinding,
        signal,
        ownership,
      );
      const saver = new JournalCheckpointSaver(
        binding.runId,
        {
          read: () => verified(() => storage.read()),
          append: (revision, payload) =>
            verified(() => storage.append(revision, payload)),
        },
        data,
      );
      const graph = compile(saver, context);
      if (graph.checkpointer !== saver) invalid();

      const readState = () =>
        runWithAgentPrivacy(graph, "getState", {
          ...saver.invocationConfig(),
          signal,
        });
      const result = await work({ graph, saver, readState, context });
      await verify();
      return result;
    });
  }

  return {
    start(input: Input, signal: AbortSignal) {
      let initial: Input;
      try {
        initial = JournalCheckpointSaver.snapshotInput(
          input,
          inputSchema,
          data,
          binding.runId,
        );
      } catch {
        invalid();
      }
      return owned(signal, async ({ graph, saver, readState, context }) => {
        const snapshot = await readState();
        if (snapshot.config.configurable?.checkpoint_id !== undefined)
          invalid();
        await context.verify();
        return runWithAgentPrivacy(graph, "invoke", initial, {
          ...saver.invocationConfig(),
          signal: context.signal,
        });
      });
    },

    recover(
      signal: AbortSignal,
      options?: { completedStateSchema: z.ZodType<Output> },
    ) {
      const completedStateSchema = options?.completedStateSchema;
      return owned(signal, async ({ graph, saver, readState, context }) => {
        const snapshot = await readState();
        const checkpointId: unknown =
          snapshot.config.configurable?.checkpoint_id;
        if (typeof checkpointId !== "string" || findPause(snapshot)) invalid();

        // Tasks with durable pending writes still need checkpoint advancement.
        if (snapshot.tasks.length === 0) {
          if (
            !completedStateSchema ||
            run.task === "compliance_close" ||
            snapshot.next.length !== 0 ||
            snapshot.metadata?.source !== "loop"
          ) {
            invalid();
          }
          const completed = completedStateSchema.safeParse(snapshot.values);
          if (!completed.success) invalid();
          return completed.data;
        }

        await context.verify();
        return saver.recover(graph, checkpointId, context.signal);
      });
    },

    readPause(signal: AbortSignal) {
      return owned(signal, async ({ readState }) =>
        findPause(await readState()),
      );
    },

    resume(
      { checkpointId, taskId, interruptId }: CheckpointPauseAddress,
      signal: AbortSignal,
    ) {
      return owned(signal, async ({ graph, saver, readState, context }) => {
        const pause = findPause(await readState());
        if (
          !pause ||
          pause.checkpointId !== checkpointId ||
          pause.taskId !== taskId ||
          pause.interruptId !== interruptId
        ) {
          invalid();
        }
        await context.verify();
        const decision = await verifyDecision(pause, context).catch(() => {
          throw new Error("AGENT_CHECKPOINT_DECISION_DENIED");
        });
        await context.verify();
        // The saver rechecks the head, confirms the decision and dispatches
        // through the privacy guard under the same ownership.
        return saver.resume(
          graph,
          checkpointId,
          interruptId,
          decision,
          context.signal,
        );
      });
    },
  };
}
