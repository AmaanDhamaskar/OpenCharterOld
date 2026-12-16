import { z } from "zod";

const count = z.number().int().nonnegative();
const usageSchema = z.strictObject({
  input_tokens: count,
  output_tokens: count,
  cache_read_input_tokens: count.nullish(),
  cache_creation_input_tokens: count.nullish(),
  cache_creation: z
    .strictObject({
      ephemeral_5m_input_tokens: count,
      ephemeral_1h_input_tokens: count,
    })
    .nullish(),
  output_tokens_details: z.strictObject({ thinking_tokens: count }).nullish(),
  server_tool_use: z
    .strictObject({
      web_fetch_requests: z.literal(0),
      web_search_requests: z.literal(0),
    })
    .nullish(),
  inference_geo: z.string().min(1).nullish(),
  service_tier: z.literal("standard").nullish(),
  speed: z.literal("standard").nullish(),
});

const messageSchema = z.strictObject({
  type: z.literal("message"),
  role: z.literal("assistant"),
  id: z.string().min(1),
  model: z.string().min(1),
  usage: z.unknown().optional(),
  content: z.unknown().optional(),
  stop_reason: z.unknown().optional(),
  stop_sequence: z.unknown().optional(),
  stop_details: z.unknown().optional(),
  container: z.unknown().optional(),
  diagnostics: z.unknown().optional(),
});

const answerSchema = z.tuple([
  z.strictObject({
    type: z.literal("text"),
    text: z.string().min(1),
    citations: z.union([z.null(), z.tuple([])]).optional(),
  }),
]);

type ExactUsage = Readonly<{
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedInputTokens: number;
  reasoningOutputTokens: number;
}>;

function readUsage(value: unknown): ExactUsage | undefined {
  const parsed = usageSchema.safeParse(value);
  if (!parsed.success) return undefined;

  const {
    input_tokens: uncachedInputTokens,
    output_tokens: outputTokens,
    cache_read_input_tokens: cacheRead,
    cache_creation_input_tokens: cacheCreation,
    cache_creation: cacheDetails,
    output_tokens_details: outputDetails,
  } = parsed.data;
  const cachedInputTokens = cacheRead ?? 0;
  const cacheWrites = cacheCreation ?? 0;
  const inputTokens = uncachedInputTokens + cachedInputTokens + cacheWrites;
  const totalTokens = inputTokens + outputTokens;
  const reasoningOutputTokens = outputDetails?.thinking_tokens ?? 0;
  if (
    inputTokens === 0 ||
    !Number.isSafeInteger(totalTokens) ||
    reasoningOutputTokens > outputTokens ||
    (cacheDetails &&
      cacheWrites - cacheDetails.ephemeral_1h_input_tokens !==
        cacheDetails.ephemeral_5m_input_tokens)
  ) {
    return undefined;
  }

  return Object.freeze({
    inputTokens,
    outputTokens,
    totalTokens,
    cachedInputTokens,
    reasoningOutputTokens,
  });
}

type FinalReply = { kind: "complete"; usage: ExactUsage } & (
  | { ok: true; content: string }
  | { ok: false; code: "invalid_reply" | "usage_overrun" }
);
type ChatExchange =
  | FinalReply
  | { kind: "ambiguous"; code: "invalid_reply" }
  | { kind: "missing-usage"; code: "missing_usage" }
  | { kind: "invalid-usage"; code: "invalid_usage" };

export function decodeAnthropicReply(
  value: unknown,
  maxInputTokens: number,
  maxOutputTokens: number,
): ChatExchange {
  const parsed = messageSchema.safeParse(value);
  if (!parsed.success) return { kind: "ambiguous", code: "invalid_reply" };

  const message = parsed.data;
  if (message.usage === undefined || message.usage === null) {
    return { kind: "missing-usage", code: "missing_usage" };
  }
  const usage = readUsage(message.usage);
  if (!usage) return { kind: "invalid-usage", code: "invalid_usage" };

  if (
    usage.inputTokens > maxInputTokens ||
    usage.outputTokens > maxOutputTokens
  ) {
    return { kind: "complete", usage, ok: false, code: "usage_overrun" };
  }

  const answer = answerSchema.safeParse(message.content);
  if (
    message.stop_reason !== "end_turn" ||
    message.stop_sequence !== null ||
    (message.stop_details !== undefined && message.stop_details !== null) ||
    (message.container !== undefined && message.container !== null) ||
    (message.diagnostics !== undefined && message.diagnostics !== null) ||
    !answer.success
  ) {
    return { kind: "complete", usage, ok: false, code: "invalid_reply" };
  }
  if (usage.outputTokens === usage.reasoningOutputTokens) {
    return { kind: "invalid-usage", code: "invalid_usage" };
  }
  return { kind: "complete", usage, ok: true, content: answer.data[0].text };
}
