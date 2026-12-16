import type { z } from "zod";
import { createAgentInputBoundary } from "../boundary/input.ts";
import { prepareAnthropicChat } from "./anthropic/index.ts";
import { prepareGoogleChat } from "./google/index.ts";
import { prepareOpenAIChat } from "./openai/index.ts";
import {
  readModelBillingEvidence,
  type ModelSettings,
  type ModelTask,
} from "./settings/index.ts";

export { runWithAgentPrivacy } from "../privacy/runtime.ts";

const adapters = {
  anthropic: prepareAnthropicChat,
  google: prepareGoogleChat,
  openai: prepareOpenAIChat,
  "openai-compatible": prepareOpenAIChat,
};

type Boundary = NonNullable<ReturnType<typeof createAgentInputBoundary>>;
type Turn = NonNullable<ReturnType<Boundary["prepareTurn"]>>;
type Attempt<T> = Extract<
  ReturnType<
    | typeof prepareAnthropicChat<T>
    | typeof prepareGoogleChat<T>
    | typeof prepareOpenAIChat<T>
  >,
  { kind: "prepared" }
>;
type Denied = Readonly<{ ok: false }>;
type Output<T> = { ok: true; value: T };
type Guard<T> = (
  callId: string,
  attempt: Attempt<T>,
  signal?: AbortSignal,
) => Promise<Output<T> | Denied>;

type GuardedChat<T> = Readonly<{
  invoke(
    callId: string,
    sources: unknown,
    signal?: AbortSignal,
  ): Promise<(Output<T> & { parseIntent: Turn["parseIntent"] }) | Denied>;
}>;

const denied: Denied = Object.freeze({ ok: false });

/** Internal bridge for a trusted worker and its run-bound budget guard. */
export function createModelRegistry<T>({
  settings,
  authority,
  run,
  schema,
  guardForTask,
}: {
  settings: ModelSettings;
  authority: unknown;
  run: unknown;
  schema: z.ZodType<T>;
  guardForTask: (task: ModelTask) => Guard<T> | undefined;
}) {
  const boundary = createAgentInputBoundary(authority, run);
  if (!boundary || boundary.grant.kind !== "interactive" || !settings.enabled)
    return undefined;

  const models = new Map<ModelTask, GuardedChat<T>>();
  return Object.freeze({
    getModel(task: ModelTask): GuardedChat<T> | undefined {
      const cached = models.get(task);
      if (cached) return cached;
      const evidence = readModelBillingEvidence(settings, task);
      if (!evidence) return undefined;
      const guard = guardForTask(task);
      if (!guard) return undefined;
      const prepare = adapters[evidence.route.provider];

      const model: GuardedChat<T> = Object.freeze({
        async invoke(callId: string, sources: unknown, signal?: AbortSignal) {
          if (
            signal !== undefined &&
            (!(signal instanceof AbortSignal) || signal.aborted)
          ) {
            return denied;
          }

          const turn = boundary.prepareTurn(sources);
          if (!turn || turn.messages.length < 2) return denied;

          const attempt = prepare(settings, task, turn, schema);
          if (attempt.kind !== "prepared") return denied;

          const output = await guard(callId, attempt, signal);
          return output.ok
            ? { ...output, parseIntent: turn.parseIntent }
            : denied;
        },
      });
      models.set(task, model);
      return model;
    },
  });
}
