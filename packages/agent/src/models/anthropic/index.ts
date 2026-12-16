import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
  AIMessageChunk,
  HumanMessage,
  SystemMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import { z } from "zod";
import type { createAgentInputBoundary } from "../../boundary/input.ts";
import { runWithAgentPrivacy } from "../../privacy/runtime.ts";
import {
  readModelBillingEvidence,
  type ModelSettings,
  type ModelTask,
} from "../settings/index.ts";
import { requestModelJson } from "../transport/index.ts";
import { decodeProviderJson } from "../transport/json.ts";
import { decodeAnthropicReply } from "./protocol.ts";

type Boundary = NonNullable<ReturnType<typeof createAgentInputBoundary>>;
type Turn = NonNullable<ReturnType<Boundary["prepareTurn"]>>;
type BillingEvidence = NonNullable<ReturnType<typeof readModelBillingEvidence>>;
type TransportError = Extract<
  Awaited<ReturnType<typeof requestModelJson>>,
  { ok: false }
>["code"];
type Exchange =
  | ReturnType<typeof decodeAnthropicReply>
  | { kind: "timeout"; code: "timeout" }
  | {
      kind: "ambiguous";
      code: Exclude<TransportError, "timeout"> | "runtime_denied";
    };
type CompleteReply = Extract<Exchange, { kind: "complete" }>;
type ProtocolError = Extract<CompleteReply, { ok: false }>["code"];
type OutputError = ProtocolError | "invalid_output" | "aborted";
type Output<T> = { ok: true; value: T } | { ok: false; code: OutputError };
type ChatOutcome<T> =
  | Exclude<Exchange, { kind: "complete" }>
  | {
      kind: "complete";
      usage: CompleteReply["usage"];
      output: Output<T>;
    };
type PreparedChat<T> =
  | {
      kind: "denied";
      code: "route_unavailable" | "invalid_schema" | "invalid_turn";
    }
  | {
      kind: "prepared";
      evidence: BillingEvidence;
      invoke: (signal?: AbortSignal) => Promise<ChatOutcome<T>>;
    };

class AnthropicChatModel extends BaseChatModel {
  readonly #send: (signal?: AbortSignal) => Promise<Exchange>;
  override disableStreaming = true;
  exchange?: Exchange;

  constructor(send: (signal?: AbortSignal) => Promise<Exchange>) {
    super({
      cache: false,
      maxRetries: 0,
      outputVersion: "v0",
      verbose: false,
    });
    this.#send = send;
  }

  _llmType(): string {
    return "anthropic-messages";
  }

  async _generate(
    _messages: BaseMessage[],
    options: this["ParsedCallOptions"],
  ): Promise<ChatResult> {
    // The transport sends the exact body prepared for this reservation.
    const exchange = await this.#send(options.signal);
    this.exchange = exchange;
    if (exchange.kind !== "complete" || !exchange.ok) {
      throw new Error("ANTHROPIC_CHAT_FAILED");
    }

    const { content, usage } = exchange;
    const message = new AIMessageChunk({
      content,
      usage_metadata: {
        input_tokens: usage.inputTokens,
        output_tokens: usage.outputTokens,
        total_tokens: usage.totalTokens,
        input_token_details: { cache_read: usage.cachedInputTokens },
        output_token_details: { reasoning: usage.reasoningOutputTokens },
      },
    });
    return { generations: [{ text: content, message }] };
  }
}

// Keep constraints that the Messages grammar can enforce on the wire.
// The original Zod schema still validates every constraint on the result.
const localConstraints = [
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "maxItems",
] as const;

const scalarKeywords = ["type", "const", "enum"];
const schemaKeywords = {
  object: ["type", "properties", "required", "additionalProperties"],
  array: ["type", "items", "minItems"],
  string: scalarKeywords,
  number: scalarKeywords,
  integer: scalarKeywords,
  boolean: scalarKeywords,
  null: scalarKeywords,
  literal: ["const", "enum"],
  union: ["anyOf"],
};

type JsonSchemaNode = z.core.JSONSchema._JSONSchema;

function normalizeResponseNode(
  node: JsonSchemaNode | JsonSchemaNode[] | undefined,
): void {
  const invalid = "ANTHROPIC_CHAT_INVALID_SCHEMA";
  if (!node || typeof node !== "object" || Array.isArray(node)) {
    throw new Error(invalid);
  }

  for (const key of localConstraints) delete node[key];
  if ((node.minItems ?? 0) > 1) delete node.minItems;
  if (node.oneOf && !node.anyOf) {
    node.anyOf = node.oneOf;
    delete node.oneOf;
  }
  // Zod can compact nullable primitives and unions into a list of types.
  if (Array.isArray(node.type) && !node.anyOf) {
    node.anyOf = node.type.map((type) => ({ type }));
    delete node.type;
  }

  const kind = node.type ?? (node.anyOf ? "union" : "literal");
  if (
    typeof kind !== "string" ||
    !Object.hasOwn(schemaKeywords, kind) ||
    (kind === "literal" && node.const === undefined && !node.enum?.length) ||
    Object.keys(node).some(
      (key) =>
        key !== "description" &&
        key !== "title" &&
        !schemaKeywords[kind].includes(key),
    )
  ) {
    throw new Error(invalid);
  }

  if (kind === "union") {
    if (!node.anyOf?.length) throw new Error(invalid);
    for (const branch of node.anyOf) normalizeResponseNode(branch);
  } else if (kind === "array") {
    normalizeResponseNode(node.items);
  } else if (kind === "object") {
    const properties = Object.entries(node.properties ?? {});
    const required = new Set(node.required);
    if (
      node.additionalProperties !== false ||
      properties.length !== required.size ||
      properties.some(([key]) => !required.has(key))
    ) {
      throw new Error(invalid);
    }
    node.required ??= [];
    for (const [, child] of properties) normalizeResponseNode(child);
  }
}

function responseSchema(schema: z.ZodType) {
  const jsonSchema = z.toJSONSchema(schema, {
    io: "input",
    target: "draft-2020-12",
    cycles: "throw",
  });
  if (jsonSchema.type !== "object") {
    throw new Error("ANTHROPIC_CHAT_INVALID_SCHEMA");
  }

  // Validate the final wire tree, including nodes synthesized during conversion.
  delete jsonSchema.$schema;
  normalizeResponseNode(jsonSchema);
  return jsonSchema;
}

function validateOutput<T>(content: unknown, schema: z.ZodType<T>): Output<T> {
  if (typeof content === "string") {
    try {
      // Use the bounded duplicate-key scanner without treating answer fields
      // named usage as provider billing data.
      const values = decodeProviderJson("[" + content + "]");
      if (Array.isArray(values) && values.length === 1) {
        const result = schema.safeParse(values[0]);
        if (result.success) return { ok: true, value: result.data };
      }
    } catch {
      return { ok: false, code: "invalid_output" };
    }
  }
  return { ok: false, code: "invalid_output" };
}

/** Give the budget guard the exact route evidence before it invokes this attempt. */
export function prepareAnthropicChat<T>(
  settings: ModelSettings,
  task: ModelTask,
  turn: Turn,
  schema: z.ZodType<T>,
): PreparedChat<T> {
  const evidence = readModelBillingEvidence(settings, task);
  if (
    !settings.enabled ||
    !evidence ||
    evidence.route.provider !== "anthropic"
  ) {
    return { kind: "denied", code: "route_unavailable" };
  }

  const { route, bounds } = evidence;
  const { messages } = turn;
  const [system, ...userMessages] = messages;
  if (
    system?.role !== "system" ||
    !userMessages.length ||
    userMessages.some(({ role }) => role !== "user")
  ) {
    return { kind: "denied", code: "invalid_turn" };
  }

  let body: string;
  try {
    body = JSON.stringify({
      model: route.model,
      system: system.content,
      messages: userMessages,
      stream: false,
      max_tokens: bounds.output.tokens,
      thinking: { type: "disabled" },
      service_tier: "standard_only",
      output_config: {
        format: {
          type: "json_schema",
          schema: responseSchema(schema),
        },
      },
    });
  } catch {
    return { kind: "denied", code: "invalid_schema" };
  }

  let used = false;
  return {
    kind: "prepared",
    evidence,
    async invoke(signal) {
      if (used) return { kind: "ambiguous", code: "runtime_denied" };
      used = true;
      if (signal?.aborted) return { kind: "ambiguous", code: "aborted" };

      const model = new AnthropicChatModel(async (cancellation) => {
        const result = await requestModelJson(
          settings,
          task,
          body,
          cancellation,
        );
        if (result.ok) {
          return decodeAnthropicReply(
            result.value,
            bounds.input.tokens,
            bounds.output.tokens,
          );
        }
        return result.code === "timeout"
          ? { kind: "timeout", code: result.code }
          : { kind: "ambiguous", code: result.code };
      });
      const input = messages.map(({ role, content }) => {
        const Message = role === "system" ? SystemMessage : HumanMessage;
        return new Message(content);
      });

      let content: unknown;
      try {
        const reply = await runWithAgentPrivacy(model, "invoke", input, {
          signal,
        });
        content = reply.content;
      } catch {
        // Keep any verified usage even if LangChain rejects the completion.
      }

      const exchange = model.exchange;
      if (!exchange) {
        return {
          kind: "ambiguous",
          code: signal?.aborted ? "aborted" : "runtime_denied",
        };
      }
      if (exchange.kind !== "complete") return exchange;

      const output: Output<T> = signal?.aborted
        ? { ok: false, code: "aborted" }
        : exchange.ok
          ? validateOutput(content, schema)
          : { ok: false, code: exchange.code };
      return { kind: "complete", usage: exchange.usage, output };
    },
  };
}
