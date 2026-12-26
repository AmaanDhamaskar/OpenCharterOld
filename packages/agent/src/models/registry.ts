import { deriveAgentRunGrant } from "@opencharter/core";
import { z } from "zod";
import { createAgentInputBoundary } from "../boundary/input.ts";
import {
  financingDraftSchema,
  financingModelInstructions,
  financingQuestionText,
  type FinancingModelInput,
} from "../skills/drafts/financing.ts";
import { matchSweepWording } from "../sweeps/graphs/explanation.ts";
import { prepareAnthropicChat } from "./anthropic/index.ts";
import { prepareGoogleChat } from "./google/index.ts";
import { prepareOpenAIChat } from "./openai/index.ts";
import {
  readModelBillingEvidence,
  type ModelSettings,
  type ModelTask,
} from "./settings/index.ts";

export type { FinancingModelInput } from "../skills/drafts/financing.ts";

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

/** Prepare only a T25 financing question under the issued simulation grant. */
export function bindFinancingModelPreparation({
  settings,
  authority,
  run,
}: {
  settings: ModelSettings;
  authority: unknown;
  run: unknown;
}) {
  const grant = deriveAgentRunGrant(authority, run);
  if (grant?.kind !== "interactive" || grant.task !== "equity_simulation") {
    return undefined;
  }

  const task = "drafting";
  const evidence = readModelBillingEvidence(settings, task);
  if (!evidence) return undefined;
  const prepare = adapters[evidence.route.provider];

  return ({ instructions, question }: FinancingModelInput) => {
    if (instructions !== financingModelInstructions) return undefined;
    const text = financingQuestionText.safeParse(question);
    if (!text.success) return undefined;

    const attempt = prepare(
      settings,
      task,
      {
        messages: [
          { role: "system", content: financingModelInstructions },
          { role: "user", content: text.data },
        ],
        tools: [],
        parseIntent: () => undefined,
      },
      financingDraftSchema,
    );
    return attempt.kind === "prepared" ? attempt : undefined;
  };
}

/** Prepare a T35 wording attempt for the worker's live T99 sweep budget. */
export function bindSweepModelPreparation({
  settings,
  authority,
  run,
}: {
  settings: ModelSettings;
  authority: unknown;
  run: unknown;
}) {
  const grant = deriveAgentRunGrant(authority, run);
  if (grant?.kind !== "scheduled" || grant.tools.length || !settings?.enabled) {
    return undefined;
  }

  // Wording selection always uses the deployment's drafting task.
  const task = "drafting";
  const evidence = readModelBillingEvidence(settings, task);
  if (!evidence) return undefined;
  const prepare = adapters[evidence.route.provider];

  return (request: unknown) => {
    const wording = matchSweepWording(grant.task, request);
    if (!wording) return undefined;

    const { callId, instruction, summaries, proposedNextStep } = wording;
    const schema = z.strictObject({
      summary: z.enum(summaries),
      proposedNextStep: z.literal(proposedNextStep),
    });
    const attempt = prepare(
      settings,
      task,
      {
        messages: [
          { role: "system", content: instruction },
          {
            role: "user",
            content: JSON.stringify({ summaries, proposedNextStep }),
          },
        ],
        tools: [],
        // Adapters share the interactive turn type and only read messages.
        parseIntent: () => undefined,
      },
      schema,
    );
    if (attempt.kind !== "prepared") return undefined;
    return Object.freeze({ callId, attempt: Object.freeze(attempt) });
  };
}
