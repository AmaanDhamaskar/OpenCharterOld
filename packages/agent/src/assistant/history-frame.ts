import {
  agentWireLimits,
  encodeAgentFrame,
  readAgentStream,
  type AgentWireRequest,
} from "@opencharter/core";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { invalid } from "../checkpoints/format.ts";
import type { AssistantState, FinalEvent } from "./state.ts";

type Reference = Readonly<{
  purpose: "tool-result";
  sequence: number;
  payloadId: string;
}>;

export type ReadAuthenticatedAssistantOutput = (
  address: Readonly<{
    revision: number;
    binding: AgentWireRequest["binding"];
    reference: Reference;
  }>,
  signal: AbortSignal,
) => Promise<
  | {
      reference: Reference;
      /** Caller-owned T93 plaintext, including its registration header. */
      plaintext: Uint8Array;
    }
  | undefined
>;

const marker = "opencharter.assistant-output.v1\n";
const inlineLimit = 36_000;

function sha256(frame: Uint8Array) {
  return createHash("sha256").update(frame).digest("hex");
}

async function readFinal(
  request: AgentWireRequest,
  frame: Buffer,
  signal: AbortSignal,
): Promise<FinalEvent> {
  if (
    !frame.length ||
    frame.length > agentWireLimits.frameBytes + 1 ||
    frame.indexOf(10) !== frame.length - 1
  ) {
    invalid();
  }
  const accepted = encodeAgentFrame(request, 0, {
    type: "progress",
    step: "accepted",
  });
  if (!accepted) invalid();
  try {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(accepted);
        controller.enqueue(frame);
        controller.close();
      },
    });
    for await (const event of readAgentStream(stream, request, signal)) {
      if (event.type === "final") return event;
    }
  } finally {
    accepted.fill(0);
  }
  invalid();
}

export async function readHistoryFrame({
  stored,
  request,
  originalSessionId,
  revision,
  outcomeSequence,
  signal,
  readExternal,
}: {
  stored: NonNullable<AssistantState["outcome"]>["frame"];
  request: AgentWireRequest;
  originalSessionId: string;
  revision: number;
  outcomeSequence: number;
  signal: AbortSignal;
  readExternal?: ReadAuthenticatedAssistantOutput;
}) {
  if (Array.isArray(stored)) {
    const encoded = stored.join("");
    const frame = Buffer.from(encoded, "base64url");
    try {
      if (
        frame.length > inlineLimit ||
        encoded !== frame.toString("base64url")
      ) {
        invalid();
      }
      return { event: await readFinal(request, frame, signal) };
    } finally {
      frame.fill(0);
    }
  }

  const { sequence, payloadId, digest } = stored;
  if (!readExternal || sequence >= outcomeSequence) invalid();
  const reference = { purpose: "tool-result", sequence, payloadId } as const;
  const header = Buffer.from(
    marker +
      createHash("sha256")
        .update(originalSessionId)
        .update(JSON.stringify(request))
        .digest("hex"),
    "ascii",
  );
  const record = await readExternal(
    {
      revision,
      binding: structuredClone(request.binding),
      reference: { ...reference },
    },
    signal,
  );
  if (!record) invalid();
  try {
    signal.throwIfAborted();
    const bytes = record.plaintext;
    if (
      !isDeepStrictEqual(record.reference, reference) ||
      bytes.byteLength <= header.length + inlineLimit ||
      bytes.byteLength > header.length + agentWireLimits.frameBytes + 1
    ) {
      invalid();
    }
    const plaintext = Buffer.from(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength,
    );
    if (!plaintext.subarray(0, header.length).equals(header)) invalid();
    const frame = plaintext.subarray(header.length);
    if (sha256(frame) !== digest) invalid();
    return { event: await readFinal(request, frame, signal), reference };
  } finally {
    record.plaintext.fill(0);
  }
}
