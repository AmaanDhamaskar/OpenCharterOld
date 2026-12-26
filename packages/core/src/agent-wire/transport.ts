import { parseCanonicalAgentJson } from "./json.ts";
import {
  agentWireFrameSchema,
  agentWireLimits,
  agentWireRequestSchema,
  matchesAgentBinding,
  matchesAgentEvent,
  progressSteps,
  type AgentWireEvent,
  type AgentWireRequest,
} from "./schemas.ts";

const encoder = new TextEncoder();
const lf = 10;

export function parseAgentRequest(bytes: Uint8Array) {
  return parseCanonicalAgentJson(
    bytes,
    agentWireLimits.requestBytes,
    agentWireRequestSchema,
  );
}

export function encodeAgentRequest(request: AgentWireRequest) {
  const bytes = encoder.encode(JSON.stringify(request));
  return parseAgentRequest(bytes) ? bytes : undefined;
}

export function encodeAgentFrame(
  request: AgentWireRequest,
  sequence: number,
  event: AgentWireEvent,
) {
  const json = JSON.stringify({
    version: 1,
    binding: request.binding,
    sequence,
    event,
  });
  const bytes = encoder.encode(json);
  const frame = parseCanonicalAgentJson(
    bytes,
    agentWireLimits.frameBytes,
    agentWireFrameSchema,
  );
  return frame && matchesAgentEvent(request, frame.event)
    ? encoder.encode(json + "\n")
    : undefined;
}

export class AgentWireStreamError extends Error {
  readonly code: "invalid_stream" | "cancelled";

  constructor(code: "invalid_stream" | "cancelled") {
    super(code);
    this.name = "AgentWireStreamError";
    this.code = code;
  }
}

/** Stream inert progress and release the single outcome only after verified EOF. */
export async function* readAgentStream(
  stream: ReadableStream<Uint8Array>,
  expected: AgentWireRequest,
  signal?: AbortSignal,
): AsyncGenerator<AgentWireEvent> {
  const reader = stream.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  const buffer = new Uint8Array(agentWireLimits.frameBytes);
  let used = 0;
  let bytes = 0;
  let sequence = 0;
  let lastStep = -1;
  let final: AgentWireEvent | undefined;
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const request = agentWireRequestSchema.parse(expected);
    for (;;) {
      signal?.throwIfAborted();
      const chunk = await reader.read();
      signal?.throwIfAborted();
      if (chunk.done) break;
      if (!(chunk.value instanceof Uint8Array) || chunk.value.length === 0) {
        throw new Error();
      }
      bytes += chunk.value.length;
      if (bytes > agentWireLimits.streamBytes) throw new Error();

      let offset = 0;
      while (offset < chunk.value.length) {
        if (final || sequence >= agentWireLimits.frames) throw new Error();
        const newline = chunk.value.indexOf(lf, offset);
        const end = newline < 0 ? chunk.value.length : newline;
        if (used + end - offset > buffer.length) throw new Error();
        buffer.set(chunk.value.subarray(offset, end), used);
        used += end - offset;
        offset = end + 1;
        if (newline < 0) break;

        const frame = parseCanonicalAgentJson(
          buffer.subarray(0, used),
          buffer.length,
          agentWireFrameSchema,
        );
        used = 0;
        if (
          !frame ||
          frame.sequence !== sequence ||
          !matchesAgentBinding(frame.binding, request.binding) ||
          !matchesAgentEvent(request, frame.event)
        ) {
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
    throw new AgentWireStreamError(
      signal?.aborted ? "cancelled" : "invalid_stream",
    );
  } finally {
    signal?.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}
