import { z } from "zod";

const count = z.number().int().nonnegative();
const unused = z.literal(0).optional();

const usageSchema = z.strictObject({
  prompt_tokens: count.positive(),
  completion_tokens: count,
  total_tokens: count,
  prompt_tokens_details: z
    .strictObject({
      cached_tokens: count.optional(),
      text_tokens: count.optional(),
      audio_tokens: unused,
      image_tokens: unused,
      cache_write_tokens: unused,
    })
    .nullish(),
  completion_tokens_details: z
    .strictObject({
      reasoning_tokens: count.optional(),
      text_tokens: count.optional(),
      audio_tokens: unused,
      accepted_prediction_tokens: unused,
      rejected_prediction_tokens: unused,
    })
    .nullish(),
});

const completionSchema = z.object({
  object: z.literal("chat.completion"),
  id: z.string().min(1),
  created: count,
  model: z.string().min(1),
  error: z.never().optional(),
  usageMetadata: z.never().optional(),
  choices: z.unknown().optional(),
  usage: z.unknown().optional(),
});

const singleChoiceSchema = z.tuple([
  z.object({
    index: z.literal(0),
    finish_reason: z.enum([
      "stop",
      "length",
      "content_filter",
      "tool_calls",
      "function_call",
    ]),
    message: z.unknown().optional(),
    delta: z.never().optional(),
  }),
]);

const assistantMessageSchema = z.strictObject({
  role: z.literal("assistant"),
  content: z.string().min(1),
  refusal: z.null().optional(),
  function_call: z.null().optional(),
  tool_calls: z.tuple([]).optional(),
  audio: z.null().optional(),
  annotations: z.tuple([]).optional(),
});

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
    prompt_tokens: inputTokens,
    completion_tokens: outputTokens,
    total_tokens: totalTokens,
    prompt_tokens_details: inputDetails,
    completion_tokens_details: outputDetails,
  } = parsed.data;
  const cachedInputTokens = inputDetails?.cached_tokens ?? 0;
  const reasoningOutputTokens = outputDetails?.reasoning_tokens ?? 0;
  if (
    totalTokens - inputTokens !== outputTokens ||
    cachedInputTokens > inputTokens ||
    (inputDetails?.text_tokens ?? 0) > inputTokens ||
    (outputDetails?.text_tokens ?? 0) > outputTokens - reasoningOutputTokens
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

export function decodeOpenAIReply(
  value: unknown,
  maxInputTokens: number,
  maxOutputTokens: number,
): ChatExchange {
  const parsed = completionSchema.safeParse(value);
  if (!parsed.success) return { kind: "ambiguous", code: "invalid_reply" };

  const { usage: rawUsage } = parsed.data;
  if (rawUsage === undefined || rawUsage === null) {
    return { kind: "missing-usage", code: "missing_usage" };
  }
  const usage = readUsage(rawUsage);
  if (!usage) return { kind: "invalid-usage", code: "invalid_usage" };

  if (
    usage.inputTokens > maxInputTokens ||
    usage.outputTokens > maxOutputTokens
  ) {
    return { kind: "complete", usage, ok: false, code: "usage_overrun" };
  }

  const choices = singleChoiceSchema.safeParse(parsed.data.choices);
  if (!choices.success) {
    return { kind: "complete", usage, ok: false, code: "invalid_reply" };
  }
  const [choice] = choices.data;
  const assistant = assistantMessageSchema.safeParse(choice.message);
  if (choice.finish_reason !== "stop" || !assistant.success) {
    return { kind: "complete", usage, ok: false, code: "invalid_reply" };
  }
  if (usage.outputTokens === usage.reasoningOutputTokens) {
    return { kind: "invalid-usage", code: "invalid_usage" };
  }
  return { kind: "complete", usage, ok: true, content: assistant.data.content };
}
