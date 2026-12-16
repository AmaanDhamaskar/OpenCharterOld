import { z } from "zod";

const count = z.number().int().nonnegative();
const textTokenDetails = z
  .union([
    z.tuple([]),
    z.tuple([
      z.strictObject({ modality: z.literal("TEXT"), tokenCount: count }),
    ]),
  ])
  .optional();

const usageSchema = z.strictObject({
  promptTokenCount: count.positive(),
  candidatesTokenCount: count.optional(),
  totalTokenCount: count.positive(),
  cachedContentTokenCount: count.optional(),
  thoughtsTokenCount: count.optional(),
  toolUsePromptTokenCount: count.optional(),
  promptTokensDetails: textTokenDetails,
  cacheTokensDetails: textTokenDetails,
  candidatesTokensDetails: textTokenDetails,
  toolUsePromptTokensDetails: textTokenDetails,
  trafficType: z.enum(["TRAFFIC_TYPE_UNSPECIFIED", "ON_DEMAND"]).optional(),
  serviceTier: z.enum(["unspecified", "standard"]).optional(),
});

const usageEnvelope = z.object({
  usageMetadata: z.unknown().optional(),
  candidates: z.unknown().optional(),
  error: z.never().optional(),
  usage: z.never().optional(),
});

const candidateUsage = z.object({
  tokenCount: z.unknown().optional(),
  content: z.unknown().optional(),
});
const candidateContent = z.object({ parts: z.array(z.unknown()) });
const candidatePart = z.record(z.string(), z.unknown());
const nonTextDataFields = [
  "inlineData",
  "fileData",
  "functionCall",
  "functionResponse",
  "executableCode",
  "codeExecutionResult",
];

const safetyRatings = z
  .array(
    z.strictObject({
      category: z.enum([
        "HARM_CATEGORY_HARASSMENT",
        "HARM_CATEGORY_HATE_SPEECH",
        "HARM_CATEGORY_SEXUALLY_EXPLICIT",
        "HARM_CATEGORY_DANGEROUS_CONTENT",
        "HARM_CATEGORY_CIVIC_INTEGRITY",
      ]),
      probability: z.enum(["NEGLIGIBLE", "LOW", "MEDIUM", "HIGH"]),
      blocked: z.literal(false).optional(),
    }),
  )
  .optional();

const completionSchema = z.strictObject({
  usageMetadata: z.unknown(),
  modelVersion: z.string().optional(),
  responseId: z.string().optional(),
  createTime: z.string().optional(),
  modelStatus: z.unknown().optional(),
  promptFeedback: z.strictObject({ safetyRatings }).optional(),
  candidates: z.tuple([
    z.strictObject({
      index: z.literal(0).optional(),
      finishReason: z.literal("STOP"),
      finishMessage: z.string().optional(),
      safetyRatings,
      citationMetadata: z.unknown().optional(),
      avgLogprobs: z.number().optional(),
      tokenCount: count.optional(),
      content: z.strictObject({
        role: z.literal("model"),
        parts: z
          .array(
            z.strictObject({
              text: z.string(),
              thought: z.literal(false).optional(),
              thoughtSignature: z.base64().min(1).optional(),
            }),
          )
          .min(1),
      }),
    }),
  ]),
});

function matchesDetails(
  details: z.infer<typeof textTokenDetails>,
  tokens: number,
): boolean {
  return details === undefined || (details[0]?.tokenCount ?? 0) === tokens;
}

function readCandidateOutput(value: unknown) {
  const content = candidateContent.safeParse(value);
  if (!content.success) return { visible: false, reasoning: false };

  let visible = false;
  let reasoning = false;
  for (const value of content.data.parts) {
    const part = candidatePart.safeParse(value);
    if (!part.success) continue;

    const { text, thought } = part.data;
    if (typeof text === "string" && text.length > 0) {
      if (thought === true) reasoning = true;
      else visible = true;
    }
    if (nonTextDataFields.some((field) => part.data[field] != null)) {
      visible = true;
    }
  }
  return { visible, reasoning };
}

function matchesCandidateCounts(
  candidates: unknown,
  candidateTokens: number,
  thoughtTokens: number,
): boolean {
  if (!Array.isArray(candidates) || candidates.length === 0) return true;

  let remaining = candidateTokens;
  let reported = 0;
  let uncountedWithOutput = 0;
  let candidatesWithThoughts = 0;
  for (const candidate of candidates) {
    const result = candidateUsage.safeParse(candidate);
    if (!result.success) continue;

    const tokens = count.optional().safeParse(result.data.tokenCount);
    if (!tokens.success) return false;

    const output = readCandidateOutput(result.data.content);
    if (output.reasoning) candidatesWithThoughts++;
    if (tokens.data === undefined) {
      if (output.visible) uncountedWithOutput++;
      continue;
    }
    if (tokens.data > remaining || (tokens.data === 0 && output.visible)) {
      return false;
    }
    remaining -= tokens.data;
    reported++;
  }

  // The remainder must cover each uncounted candidate with visible output.
  // The thought aggregate covers thought text independently.
  return (
    uncountedWithOutput <= remaining &&
    candidatesWithThoughts <= thoughtTokens &&
    (reported < candidates.length || remaining === 0)
  );
}

function readUsage(value: unknown) {
  const result = usageSchema.safeParse(value);
  if (!result.success) return undefined;

  const data = result.data;
  // Protobuf JSON can omit zero counts. The reported total must still
  // reconcile with all four token categories.
  const candidateTokens = data.candidatesTokenCount ?? 0;
  const toolPromptTokens = data.toolUsePromptTokenCount ?? 0;
  const cachedInputTokens = data.cachedContentTokenCount ?? 0;
  const reasoningOutputTokens = data.thoughtsTokenCount ?? 0;
  const inputTokens = data.promptTokenCount + toolPromptTokens;
  const outputTokens = candidateTokens + reasoningOutputTokens;
  const totalTokens = data.totalTokenCount;
  if (
    !Number.isSafeInteger(inputTokens) ||
    !Number.isSafeInteger(outputTokens) ||
    totalTokens - inputTokens !== outputTokens ||
    cachedInputTokens > data.promptTokenCount ||
    !matchesDetails(data.promptTokensDetails, data.promptTokenCount) ||
    !matchesDetails(data.cacheTokensDetails, cachedInputTokens) ||
    !matchesDetails(data.candidatesTokensDetails, candidateTokens) ||
    !matchesDetails(data.toolUsePromptTokensDetails, toolPromptTokens)
  ) {
    return undefined;
  }

  const usage = Object.freeze({
    inputTokens,
    outputTokens,
    totalTokens,
    cachedInputTokens,
    reasoningOutputTokens,
  });
  return { usage, candidateTokens, toolPromptTokens };
}

type Usage = NonNullable<ReturnType<typeof readUsage>>["usage"];
type FinalReply = { kind: "complete"; usage: Usage } & (
  | { ok: true; content: string }
  | { ok: false; code: "invalid_reply" | "usage_overrun" }
);
type ChatExchange =
  | FinalReply
  | { kind: "ambiguous"; code: "invalid_reply" }
  | { kind: "missing-usage"; code: "missing_usage" }
  | { kind: "invalid-usage"; code: "invalid_usage" };

export function decodeGoogleReply(
  value: unknown,
  maxInputTokens: number,
  maxOutputTokens: number,
): ChatExchange {
  const envelope = usageEnvelope.safeParse(value);
  if (!envelope.success) return { kind: "ambiguous", code: "invalid_reply" };

  const rawUsage = envelope.data.usageMetadata;
  if (rawUsage === undefined || rawUsage === null) {
    return { kind: "missing-usage", code: "missing_usage" };
  }
  const billing = readUsage(rawUsage);
  if (!billing) return { kind: "invalid-usage", code: "invalid_usage" };

  const { usage, candidateTokens, toolPromptTokens } = billing;
  if (
    !matchesCandidateCounts(
      envelope.data.candidates,
      candidateTokens,
      usage.reasoningOutputTokens,
    )
  ) {
    return { kind: "invalid-usage", code: "invalid_usage" };
  }

  if (
    usage.inputTokens > maxInputTokens ||
    usage.outputTokens > maxOutputTokens
  ) {
    return { kind: "complete", usage, ok: false, code: "usage_overrun" };
  }

  const reply = completionSchema.safeParse(value);
  if (!reply.success || toolPromptTokens > 0 || candidateTokens === 0) {
    return { kind: "complete", usage, ok: false, code: "invalid_reply" };
  }
  const [candidate] = reply.data.candidates;
  const content = candidate.content.parts.map(({ text }) => text).join("");
  if (!content.trim()) {
    return { kind: "complete", usage, ok: false, code: "invalid_reply" };
  }

  return { kind: "complete", usage, ok: true, content };
}
