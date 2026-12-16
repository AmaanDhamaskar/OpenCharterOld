import { readModelSettings, type ModelTask } from "@opencharter/agent";
import type { z } from "zod";
import { bindModelPreparation } from "../../../../../packages/agent/src/models/registry.ts";
import { createSupabaseGuardedModelCall } from "../budget/supabase.ts";
import { sessionSchema, type AgentJournalSession } from "../journal/schema.ts";

const denied = Object.freeze({ ok: false as const });

/** Bind the worker's verified interactive run and a trusted response schema. */
export function createWorkerModelRegistry<T>({
  authority,
  session,
  schema,
  env = process.env,
}: {
  authority: unknown;
  session: AgentJournalSession;
  schema: z.ZodType<T>;
  env?: NodeJS.ProcessEnv;
}) {
  const settings = readModelSettings(env);
  const parsed = sessionSchema.safeParse(session);
  if (!parsed.success) return undefined;
  const boundSession = parsed.data;
  const databaseEnv = {
    NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY,
  };

  const prepareModel = bindModelPreparation({
    settings,
    authority,
    run: boundSession.run,
    schema,
  });
  if (!prepareModel) return undefined;

  const bindModel = (task: ModelTask) => {
    const prepare = prepareModel(task);
    if (!prepare) return undefined;
    const guard = createSupabaseGuardedModelCall({
      env: databaseEnv,
      session: boundSession,
      settings,
      task,
    });
    if (!guard) return undefined;

    return Object.freeze({
      async invoke(callId: string, sources: unknown, signal?: AbortSignal) {
        if (
          signal !== undefined &&
          (!(signal instanceof AbortSignal) || signal.aborted)
        ) {
          return denied;
        }

        const prepared = prepare(sources);
        if (!prepared) return denied;
        const { attempt, parseIntent } = prepared;
        const output = await guard(callId, attempt, signal);
        return output.ok ? { ...output, parseIntent } : denied;
      },
    });
  };

  type Model = NonNullable<ReturnType<typeof bindModel>>;
  const models = new Map<ModelTask, Model>();
  return Object.freeze({
    getModel(task: ModelTask) {
      const cached = models.get(task);
      if (cached) return cached;
      const model = bindModel(task);
      if (model) models.set(task, model);
      return model;
    },
  });
}
