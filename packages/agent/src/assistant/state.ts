import {
  agentToolCallSchema,
  agentWireLimits,
  encodeAgentFrame,
  parseAgentRequest,
  readAgentStream,
  type AgentWireEvent,
} from "@opencharter/core";
import { z } from "zod";
import type { GraphData } from "../checkpoints/format.ts";
import {
  complianceSelectionSchema,
  type AssistantSkillPlan,
} from "./skills/plan.ts";

const chunkSize = 8_000;
const maxChunks = 6;
const maxResultBytes = (chunkSize * maxChunks * 3) / 4;
const failureCode = z.enum([
  "denied",
  "cancelled",
  "timeout",
  "budget",
  "unavailable",
]);
const failedAttempt = z.strictObject({
  tool: z.enum([
    "read_cap_table",
    "read_vault",
    "read_obligations",
    "draft_simulation",
  ]),
  code: failureCode,
  source: z.enum(["returned", "threw", "access_check", "aborted"]),
});
const skillCall = z.union([
  agentToolCallSchema,
  z.strictObject({
    tool: z.literal("draft_simulation"),
    input: z.strictObject({ question: z.string().min(1).max(600) }),
  }),
]);

export const assistantGraphInputSchema = z.strictObject({
  request: z
    .string()
    .max(agentWireLimits.requestBytes)
    .refine((request) => !!parseAgentRequest(Buffer.from(request))),
  selection: complianceSelectionSchema.nullable(),
  mode: z.enum(["deterministic", "model"]),
});

const frameChunk = z
  .string()
  .min(1)
  .max(chunkSize)
  .regex(/^[A-Za-z0-9_-]+$/u);
const storedOutcome = z.strictObject({
  frame: z.array(frameChunk).min(1).max(maxChunks),
  gaps: z.array(z.string().max(512)).max(16),
  failedAttempt: failedAttempt.nullable(),
});

export const assistantStateSchema = assistantGraphInputSchema.extend({
  route: z
    .discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("dispatch"), call: skillCall }),
      z.strictObject({ kind: z.literal("failure"), code: failureCode }),
    ])
    .optional(),
  outcome: storedOutcome.optional(),
  verificationFailure: failureCode.nullable().optional(),
});

export const assistantGraphData = {
  channels: assistantStateSchema.shape,
  nodes: ["select", "execute", "verify"],
  interrupt: z.never(),
  resume: z.never(),
} satisfies GraphData;

export type AssistantInput = z.infer<typeof assistantGraphInputSchema>;
export type AssistantState = z.infer<typeof assistantStateSchema>;
export type FinalEvent = Extract<AgentWireEvent, { type: "final" }>;
export type FailureCode = z.infer<typeof failureCode>;
type StoredOutcome = z.infer<typeof storedOutcome>;

export function fail(code: FailureCode): FinalEvent {
  return { type: "final", result: { kind: "failure", code } };
}

export function saveAssistantOutcome(
  request: AssistantSkillPlan["request"],
  event: FinalEvent,
  gaps: readonly string[] = [],
  failedAttempt: StoredOutcome["failedAttempt"] = null,
): StoredOutcome {
  let frame = encodeAgentFrame(request, 1, event);
  let savedGaps = [...gaps];
  if (frame && frame.byteLength > maxResultBytes) {
    const partial =
      (event.result.kind === "incomplete" &&
        event.result.reason === "partial_record") ||
      (event.result.kind === "record_draft" && event.result.partialSearch);
    frame = encodeAgentFrame(request, 1, {
      type: "final",
      result: {
        kind: "incomplete",
        reason: partial ? "partial_record" : "missing_evidence",
      },
    });
    savedGaps = [...gaps, "The verified result exceeded the checkpoint limit."];
  }
  frame ??= encodeAgentFrame(request, 1, fail("unavailable"));
  if (!frame) throw new Error("ASSISTANT_INVALID_FRAME");

  // T66 limits a record to 64 KiB and each string to 8,192 units. Keep room
  // for the registered input, route, audit metadata and checkpoint envelope.
  const encoded = Buffer.from(frame).toString("base64url");
  const chunks: string[] = [];
  for (let offset = 0; offset < encoded.length; offset += chunkSize) {
    chunks.push(encoded.slice(offset, offset + chunkSize));
  }
  return storedOutcome.parse({ frame: chunks, gaps: savedGaps, failedAttempt });
}

export async function readAssistantOutcome(
  request: AssistantSkillPlan["request"],
  outcome: StoredOutcome | undefined,
  signal: AbortSignal,
): Promise<FinalEvent> {
  const accepted = encodeAgentFrame(request, 0, {
    type: "progress",
    step: "accepted",
  });
  if (!outcome || !accepted) return fail("unavailable");
  const encoded = outcome.frame.join("");
  const frame = Buffer.from(encoded, "base64url");
  if (frame.toString("base64url") !== encoded) return fail("unavailable");

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(accepted);
      controller.enqueue(frame);
      controller.close();
    },
  });
  let final: FinalEvent = fail("unavailable");
  for await (const event of readAgentStream(stream, request, signal)) {
    if (event.type === "final") final = event;
  }
  return final;
}
