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
import { decodeOpenAIReply } from "./protocol.ts";

type Boundary = NonNullable<ReturnType<typeof createAgentInputBoundary>>;
type Turn = NonNullable<ReturnType<Boundary["prepareTurn"]>>;
type BillingEvidence = NonNullable<ReturnType<typeof readModelBillingEvidence>>;
type TransportError = Extract<
  Awaited<ReturnType<typeof requestModelJson>>,
  { ok: false }
>["code"];
type Exchange =
  | ReturnType<typeof decodeOpenAIReply>
  | { kind: "timeout"; code: "timeout" }
  | {
      kind: "ambiguous";
      code: Exclude<TransportError, "timeout"> | "runtime_denied";
    };
type CompleteReply = Extract<Exchange, { kind: "complete" }>;
type ChatOutcome<T> =
  | Exclude<Exchange, { kind: "complete" }>
  | {
      kind: "complete";
      usage: CompleteReply["usage"];
      output:
        | { ok: true; value: T }
        | {
            ok: false;
            code:
              | "invalid_reply"
              | "invalid_output"
              | "usage_overrun"
              | "aborted";
          };
    };
type PreparedChat<T> =
  | { kind: "denied"; code: "route_unavailable" | "invalid_schema" }
  | {
      kind: "prepared";
      evidence: BillingEvidence;
      invoke: (signal?: AbortSignal) => Promise<ChatOutcome<T>>;
    };

class OpenAIChatModel extends BaseChatModel {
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
    return "openai-chat";
  }

  async _generate(
    _messages: BaseMessage[],
    options: this["ParsedCallOptions"],
  ): Promise<ChatResult> {
    // The transport sends the exact body prepared for this reservation.
    const exchange = await this.#send(options.signal);
    this.exchange = exchange;
    if (exchange.kind !== "complete" || !exchange.ok) {
      throw new Error("OPENAI_CHAT_FAILED");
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

function responseSchema(schema: z.ZodType) {
  const jsonSchema = z.toJSONSchema(schema, {
    io: "input",
    target: "draft-07",
    override: ({ jsonSchema }) => {
      if (jsonSchema.type !== "object") return;
      const properties = Object.keys(jsonSchema.properties ?? {});
      if (
        jsonSchema.additionalProperties !== false ||
        properties.length !== (jsonSchema.required?.length ?? 0)
      ) {
        throw new Error("OPENAI_CHAT_INVALID_SCHEMA");
      }
      jsonSchema.required ??= [];
    },
  });
  if (jsonSchema.type !== "object") {
    throw new Error("OPENAI_CHAT_INVALID_SCHEMA");
  }
  delete jsonSchema.$schema;
  return jsonSchema;
}

function validateOutput<T>(
  content: unknown,
  schema: z.ZodType<T>,
): Extract<ChatOutcome<T>, { kind: "complete" }>["output"] {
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
export function prepareOpenAIChat<T>(
  settings: ModelSettings,
  task: ModelTask,
  turn: Turn,
  schema: z.ZodType<T>,
): PreparedChat<T> {
  const evidence = readModelBillingEvidence(settings, task);
  if (
    !settings.enabled ||
    !evidence ||
    (evidence.route.provider !== "openai" &&
      evidence.route.provider !== "openai-compatible")
  ) {
    return { kind: "denied", code: "route_unavailable" };
  }

  const { route, bounds } = evidence;
  const messages = turn.messages.map(({ role, content }) => ({ role, content }));
  let body: string;
  try {
    body = JSON.stringify({
      model: route.model,
      messages,
      n: 1,
      stream: false,
      store: false,
      max_completion_tokens: bounds.output.tokens,
      parallel_tool_calls: false,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "opencharter_result",
          strict: true,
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

      const model = new OpenAIChatModel(async (cancellation) => {
        const result = await requestModelJson(
          settings,
          task,
          body,
          cancellation,
        );
        if (result.ok) {
          return decodeOpenAIReply(
            result.value,
            bounds.input.tokens,
            bounds.output.tokens,
          );
        }
        return result.code === "timeout"
          ? { kind: "timeout", code: result.code }
          : { kind: "ambiguous", code: result.code };
      });
      const input = messages.map(({ role, content }) =>
        role === "system" ? new SystemMessage(content) : new HumanMessage(content),
      );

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
      if (!exchange) return { kind: "ambiguous", code: "runtime_denied" };
      if (exchange.kind !== "complete") return exchange;

      const output = signal?.aborted
        ? ({ ok: false, code: "aborted" } as const)
        : exchange.ok
          ? validateOutput(content, schema)
          : ({ ok: false, code: exchange.code } as const);
      return { kind: "complete", usage: exchange.usage, output };
    },
  };
}
