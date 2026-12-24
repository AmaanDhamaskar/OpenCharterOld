import {
  assistantBrowserLimits,
  assistantBrowserEventSchema,
  progressSteps,
} from "@opencharter/core/agent-browser-events";
import { z } from "zod";

const lastSequence = assistantBrowserLimits.frames - 1;
const frameSchema = z.strictObject({
  version: z.literal(1),
  streamId: z
    .string()
    .regex(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    ),
  sequence: z.int().min(0).max(lastSequence),
  event: assistantBrowserEventSchema,
});

type Frame = z.infer<typeof frameSchema>;
export type AssistantBrowserEvent = Frame["event"];

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const lf = 10;

export class AssistantBrowserStreamError extends Error {
  readonly code: "invalid_stream" | "cancelled";

  constructor(code: "invalid_stream" | "cancelled") {
    super(code);
    this.name = "AssistantBrowserStreamError";
    this.code = code;
  }
}

export function encodeAssistantBrowserFrame(
  streamId: string,
  sequence: number,
  event: AssistantBrowserEvent,
): Uint8Array {
  const frame = frameSchema.parse({ version: 1, streamId, sequence, event });
  const bytes = encoder.encode(JSON.stringify(frame) + "\n");
  if (bytes.length - 1 > assistantBrowserLimits.frameBytes) throw new Error();
  return bytes;
}

function parseFrame(bytes: Uint8Array): Frame {
  const text = decoder.decode(bytes);
  const json: unknown = JSON.parse(text, (key, value: unknown) => {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      throw new Error();
    }
    return value;
  });
  // Require the encoder's spelling, including unique JSON member names.
  if (JSON.stringify(json) !== text) throw new Error();
  return frameSchema.parse(json);
}

/** Yield progress as it arrives and retain the final event until clean EOF. */
export async function* readAssistantBrowserStream(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<AssistantBrowserEvent, void, undefined> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const cancel = () => {
    void reader?.cancel().catch(() => {});
  };
  const buffer = new Uint8Array(assistantBrowserLimits.frameBytes);
  let used = 0;
  let total = 0;
  let sequence = 0;
  let streamId: string | undefined;
  let lastStep = -1;
  let final: Extract<AssistantBrowserEvent, { type: "final" }> | undefined;

  try {
    reader = stream.getReader();
    signal?.addEventListener("abort", cancel, { once: true });
    for (;;) {
      signal?.throwIfAborted();
      const chunk = await reader.read();
      signal?.throwIfAborted();
      if (chunk.done) break;

      const bytes = chunk.value;
      if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
        throw new Error();
      }
      total += bytes.length;
      if (total > assistantBrowserLimits.streamBytes) throw new Error();

      let offset = 0;
      while (offset < bytes.length) {
        if (final || sequence >= assistantBrowserLimits.frames) {
          throw new Error();
        }
        const newline = bytes.indexOf(lf, offset);
        const end = newline < 0 ? bytes.length : newline;
        if (used + end - offset > buffer.length) throw new Error();
        buffer.set(bytes.subarray(offset, end), used);
        used += end - offset;
        offset = end + 1;
        if (newline < 0) break;

        const frame = parseFrame(buffer.subarray(0, used));
        used = 0;
        streamId ??= frame.streamId;
        if (frame.sequence !== sequence || frame.streamId !== streamId) {
          throw new Error();
        }
        sequence += 1;

        if (frame.event.type === "final") {
          if (lastStep < 0 && frame.event.result.kind !== "failure") {
            throw new Error();
          }
          final = frame.event;
        } else {
          const step = progressSteps.indexOf(frame.event.step);
          if (step <= lastStep || (lastStep < 0 && step !== 0)) {
            throw new Error();
          }
          lastStep = step;
          yield frame.event;
          signal?.throwIfAborted();
        }
      }
    }
    if (used !== 0 || !final) throw new Error();
    yield final;
  } catch {
    throw new AssistantBrowserStreamError(
      signal?.aborted ? "cancelled" : "invalid_stream",
    );
  } finally {
    signal?.removeEventListener("abort", cancel);
    cancel();
    reader?.releaseLock();
  }
}
