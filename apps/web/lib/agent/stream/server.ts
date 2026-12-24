import "server-only";

import {
  readAgentStream,
  type AgentWireEvent,
  type AgentWireRequest,
} from "@opencharter/core";
import {
  AssistantBrowserStreamError,
  encodeAssistantBrowserFrame,
  type AssistantBrowserEvent,
} from "./browser.ts";

type PrivateResult = Extract<AgentWireEvent, { type: "final" }>["result"];
type BrowserFinal = Extract<AssistantBrowserEvent, { type: "final" }>;
type WireLedger = Extract<PrivateResult, { kind: "ledger_answer" }>["ledger"];

type RecheckAssistantResult = (
  result: PrivateResult,
  signal: AbortSignal,
) => boolean | Promise<boolean>;

function projectLedger({
  question,
  value,
  evidence,
  subjectLabel,
}: WireLedger) {
  const { revision, asOf, lines } = evidence;
  return { question, value, evidence: { revision, asOf, lines }, subjectLabel };
}

function projectResult(result: PrivateResult): BrowserFinal["result"] {
  switch (result.kind) {
    case "ledger_answer":
      return { kind: result.kind, ledger: projectLedger(result.ledger) };
    case "record_draft":
      return {
        kind: result.kind,
        ledger: result.ledger ? projectLedger(result.ledger) : null,
        vault: result.vault,
        partialSearch: result.partialSearch,
      };
    default:
      return result;
  }
}

/** Project an authenticated worker response for a trusted server request. */
export function projectAssistantBrowserStream(
  upstream: ReadableStream<Uint8Array>,
  expected: AgentWireRequest,
  recheckFinal: RecheckAssistantResult,
  externalSignal?: AbortSignal,
  onRelease?: (result: Exclude<PrivateResult, { kind: "failure" }>) => void,
): ReadableStream<Uint8Array> {
  const cancellation = new AbortController();
  const signal = externalSignal
    ? AbortSignal.any([externalSignal, cancellation.signal])
    : cancellation.signal;
  const streamId = crypto.randomUUID();
  const frames = projectFrames();
  let started = false;

  async function* projectFrames() {
    let sequence = 0;
    for await (const event of readAgentStream(upstream, expected, signal)) {
      if (event.type === "progress") {
        const bytes = encodeAssistantBrowserFrame(streamId, sequence++, event);
        yield { bytes };
        continue;
      }
      if (event.result.kind === "failure") {
        yield {
          bytes: encodeAssistantBrowserFrame(streamId, sequence, {
            type: "final",
            result: event.result,
          }),
        };
        return;
      }

      const projected = encodeAssistantBrowserFrame(streamId, sequence, {
        type: "final",
        result: projectResult(event.result),
      });
      let allowed = false;
      let code: "denied" | "unavailable" = "denied";
      try {
        allowed = (await recheckFinal(event.result, signal)) === true;
      } catch {
        code = "unavailable";
      }
      signal.throwIfAborted();
      if (allowed) {
        yield { bytes: projected, released: event.result };
        return;
      }
      yield {
        bytes: encodeAssistantBrowserFrame(streamId, sequence, {
          type: "final",
          result: { kind: "failure", code },
        }),
      };
    }
  }

  function stop() {
    if (!started) void upstream.cancel().catch(() => {});
    void frames.return(undefined).catch(() => {});
  }

  let onAbort: () => void;
  return new ReadableStream(
    {
      start(controller) {
        onAbort = () => {
          controller.error(new AssistantBrowserStreamError("cancelled"));
          stop();
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      },
      async pull(controller) {
        started = true;
        try {
          const frame = await frames.next();
          if (signal.aborted) return;
          if (frame.done) {
            signal.removeEventListener("abort", onAbort);
            controller.close();
          } else {
            const { bytes, released } = frame.value;
            if (released) onRelease?.(released);
            controller.enqueue(bytes);
            if (released) {
              signal.removeEventListener("abort", onAbort);
              controller.close();
              stop();
            }
          }
        } catch {
          signal.removeEventListener("abort", onAbort);
          controller.error(new AssistantBrowserStreamError("invalid_stream"));
        }
      },
      cancel() {
        signal.removeEventListener("abort", onAbort);
        cancellation.abort();
        stop();
      },
    },
    { highWaterMark: 0 },
  );
}
