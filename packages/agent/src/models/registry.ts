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

const adapters = {
  anthropic: prepareAnthropicChat,
  google: prepareGoogleChat,
  openai: prepareOpenAIChat,
  "openai-compatible": prepareOpenAIChat,
};

/** Prepare private provider attempts for the authenticated worker registry. */
export function bindModelPreparation<T>({
  settings,
  authority,
  run,
  schema,
}: {
  settings: ModelSettings;
  authority: unknown;
  run: unknown;
  schema: z.ZodType<T>;
}) {
  const boundary = createAgentInputBoundary(authority, run);
  if (!boundary || boundary.grant.kind !== "interactive" || !settings.enabled)
    return undefined;

  return (task: ModelTask) => {
    const evidence = readModelBillingEvidence(settings, task);
    if (!evidence) return undefined;
    const prepare = adapters[evidence.route.provider];

    return (sources: unknown) => {
      const turn = boundary.prepareTurn(sources);
      if (!turn || turn.messages.length < 2) return undefined;

      const attempt = prepare(settings, task, turn, schema);
      if (attempt.kind !== "prepared") return undefined;
      return { attempt, parseIntent: turn.parseIntent };
    };
  };
}
