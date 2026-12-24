import {
  agentToolCallSchema,
  agentWireLimits,
  encodeAgentFrame,
  parseAgentRequest,
  readAgentStream,
  type AgentWireEvent,
} from "@opencharter/core";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { GraphData } from "../checkpoints/format.ts";
import {
  complianceSelectionSchema,
  type AssistantSkillPlan,
} from "./skills/plan.ts";

const chunkSize = 8_000;
const maxChunks = 6;
const maxInlineFrameBytes = (chunkSize * maxChunks * 3) / 4;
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
const outputLocation = z.strictObject({
  sequence: z.int().positive(),
  payloadId: z.uuid(),
});
const storedFrame = z.union([
  z.array(frameChunk).min(1).max(maxChunks),
  outputLocation.extend({ digest: z.string().regex(/^[a-f0-9]{64}$/u) }),
]);
const storedOutcome = z.strictObject({
  frame: storedFrame,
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

type Request = AssistantSkillPlan["request"];
type OutputAddress = Readonly<{
  binding: Request["binding"];
  digest: string;
}>;
type OutputLocation = Readonly<z.infer<typeof outputLocation>>;

/** Trusted, encrypted tool-result history for frames larger than a checkpoint. */
export type AssistantOutputStore = Readonly<{
  /** Confirm a durable write, or reuse the same committed frame on retry. */
  write(
    address: OutputAddress,
    frame: Uint8Array,
    signal: AbortSignal,
  ): Promise<OutputLocation>;
  /** Return caller-owned bytes from the authenticated, exact journal location. */
  read(
    address: OutputAddress,
    location: OutputLocation,
    signal: AbortSignal,
  ): Promise<Uint8Array | undefined>;
}>;

function frameDigest(frame: Uint8Array) {
  return createHash("sha256").update(frame).digest("hex");
}

export function fail(code: FailureCode): FinalEvent {
  return { type: "final", result: { kind: "failure", code } };
}

export async function saveAssistantOutcome(
  request: Request,
  event: FinalEvent,
  store: AssistantOutputStore,
  signal: AbortSignal,
  gaps: readonly string[] = [],
  failedAttempt: StoredOutcome["failedAttempt"] = null,
): Promise<StoredOutcome> {
  const frame =
    encodeAgentFrame(request, 1, event) ??
    encodeAgentFrame(request, 1, fail("unavailable"));
  if (!frame) throw new Error("ASSISTANT_INVALID_FRAME");

  signal.throwIfAborted();
  if (frame.byteLength > maxInlineFrameBytes) {
    const digest = frameDigest(frame);
    try {
      const location = outputLocation.parse(
        await store.write({ binding: request.binding, digest }, frame, signal),
      );
      signal.throwIfAborted();
      return storedOutcome.parse({
        frame: { ...location, digest },
        gaps,
        failedAttempt,
      });
    } finally {
      frame.fill(0);
    }
  }

  // T66 limits a record to 64 KiB and each string to 8,192 units. Keep room
  // for the registered input, route, audit metadata and checkpoint envelope.
  const encoded = Buffer.from(frame).toString("base64url");
  const chunks: string[] = [];
  for (let offset = 0; offset < encoded.length; offset += chunkSize) {
    chunks.push(encoded.slice(offset, offset + chunkSize));
  }
  return storedOutcome.parse({ frame: chunks, gaps, failedAttempt });
}

export async function readAssistantOutcome(
  request: Request,
  outcome: StoredOutcome | undefined,
  store: AssistantOutputStore,
  signal: AbortSignal,
): Promise<FinalEvent> {
  const accepted = encodeAgentFrame(request, 0, {
    type: "progress",
    step: "accepted",
  });
  if (!outcome || !accepted) return fail("unavailable");

  signal.throwIfAborted();
  const stored = outcome.frame;
  let frame: Uint8Array | undefined;
  try {
    if (Array.isArray(stored)) {
      const encoded = stored.join("");
      const decoded = Buffer.from(encoded, "base64url");
      frame = decoded;
      if (decoded.toString("base64url") !== encoded) {
        return fail("unavailable");
      }
    } else {
      const { digest, ...location } = stored;
      frame = await store.read(
        { binding: request.binding, digest },
        location,
        signal,
      );
      signal.throwIfAborted();
      if (
        !frame ||
        frame.byteLength <= maxInlineFrameBytes ||
        frame.byteLength > agentWireLimits.frameBytes + 1 ||
        frameDigest(frame) !== digest
      ) {
        return fail("unavailable");
      }
    }

    const bytes = frame;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(accepted);
        controller.enqueue(bytes);
        controller.close();
      },
    });
    let final = fail("unavailable");
    for await (const event of readAgentStream(stream, request, signal)) {
      if (event.type === "final") final = event;
    }
    return final;
  } finally {
    frame?.fill(0);
  }
}
