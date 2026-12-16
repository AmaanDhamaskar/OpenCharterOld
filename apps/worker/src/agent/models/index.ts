import { readModelSettings } from "@opencharter/agent";
import { createModelRegistry } from "@opencharter/agent/models";
import type { z } from "zod";
import { createSupabaseGuardedModelCall } from "../budget/supabase.ts";
import { sessionSchema, type AgentJournalSession } from "../journal/schema.ts";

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

  return createModelRegistry({
    settings,
    authority,
    run: boundSession.run,
    schema,
    guardForTask: (task) =>
      createSupabaseGuardedModelCall({
        env: databaseEnv,
        session: boundSession,
        settings,
        task,
      }),
  });
}
