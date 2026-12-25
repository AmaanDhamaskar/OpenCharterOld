import type {
  AssistantSubmission,
  AssistantTransport,
} from "../../components/agent/submission.ts";
import {
  assistantResultReference,
  assistantResultReferenceHeader,
  assistantSourceDisplay,
} from "./source/protocol.ts";
import type { LoadAssistantSource } from "./source/types.ts";
import {
  AssistantBrowserStreamError,
  encodeAssistantBrowserFrame,
  readAssistantBrowserStream,
} from "./stream/browser.ts";

function post(path: string, payload: unknown, signal: AbortSignal) {
  return fetch(path, {
    method: "POST",
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

function mediaType(response: Response) {
  return response.headers.get("Content-Type")?.split(";")[0]?.toLowerCase();
}

function discard(response: Response) {
  void response.body?.cancel().catch(() => {});
}

async function isDenial(response: Response, signal: AbortSignal) {
  const code =
    response.status === 401
      ? "unauthenticated"
      : response.status === 403
        ? "forbidden"
        : null;
  if (!code || mediaType(response) !== "application/json" || !response.body)
    return false;

  const reader = response.body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  const bytes = new Uint8Array(128);
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (size + value.length > bytes.length) return false;
      bytes.set(value, size);
      size += value.length;
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, size),
    );
    return text === JSON.stringify({ code });
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

type Attempt = {
  controller: AbortController;
  signal: AbortSignal;
  reference?: string;
};

/** Keep the panel and source viewer on the same in-memory result. */
export function createAssistantBrowserTransport() {
  let active: Attempt | null = null;
  let opening: AbortController | null = null;

  function reset() {
    active?.controller.abort();
    active = null;
    opening?.abort();
    opening = null;
  }

  async function transport(
    submission: AssistantSubmission,
    cancellation: AbortSignal,
    closureConfirmation?: string,
  ) {
    reset();
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, cancellation]);
    const attempt: Attempt = { controller, signal };
    active = attempt;
    signal.throwIfAborted();

    const payload = closureConfirmation
      ? { ...submission, closureConfirmation }
      : submission;
    const response = await post("/api/agent", payload, signal);
    if (signal.aborted) {
      discard(response);
      signal.throwIfAborted();
    }

    const streamId = crypto.randomUUID();
    if (await isDenial(response, signal)) {
      signal.throwIfAborted();
      return new ReadableStream<Uint8Array>({
        start(output) {
          output.enqueue(
            encodeAssistantBrowserFrame(streamId, 0, {
              type: "final",
              result: { kind: "failure", code: "denied" },
            }),
          );
          output.close();
        },
      });
    }

    const reference = assistantResultReference.safeParse(
      response.headers.get(assistantResultReferenceHeader),
    );
    if (
      response.status !== 200 ||
      mediaType(response) !== "application/x-ndjson" ||
      !response.body ||
      !reference.success
    ) {
      discard(response);
      throw new Error("Assistant response unavailable");
    }

    // T42 receives the existing public frames. Only a verified final and
    // clean EOF can link its result to the reference from the response header.
    const events = readAssistantBrowserStream(response.body, signal);
    let sequence = 0;
    let cancelled = false;
    return new ReadableStream<Uint8Array>(
      {
        async pull(output) {
          try {
            const { done, value } = await events.next();
            if (done) {
              output.close();
              return;
            }
            signal.throwIfAborted();
            const frame = encodeAssistantBrowserFrame(
              streamId,
              sequence++,
              value,
            );
            if (value.type === "final" && value.result.kind !== "failure")
              attempt.reference = reference.data;
            output.enqueue(frame);
          } catch (error) {
            // cancel() closes the outer body while a read may be pending.
            if (!cancelled)
              output.error(
                signal.aborted
                  ? new AssistantBrowserStreamError("cancelled")
                  : error,
              );
          }
        },
        cancel() {
          cancelled = true;
          controller.abort();
          delete attempt.reference;
          void events.return(undefined).catch(() => {});
          if (!response.body?.locked) discard(response);
        },
      },
      { highWaterMark: 0 },
    );
  }

  const loadSource: LoadAssistantSource = async (locator, cancellation) => {
    opening?.abort();
    const attempt = active;
    const reference = attempt?.reference;
    if (!attempt || !reference || attempt.signal.aborted) return null;

    const controller = new AbortController();
    opening = controller;
    const signal = AbortSignal.any([
      controller.signal,
      attempt.signal,
      cancellation,
      AbortSignal.timeout(10_000),
    ]);
    try {
      signal.throwIfAborted();
      const response = await post(
        "/api/agent/source",
        { reference, locator },
        signal,
      );
      if (
        signal.aborted ||
        response.status !== 200 ||
        mediaType(response) !== "application/json"
      ) {
        discard(response);
        return null;
      }
      const parsed = assistantSourceDisplay.safeParse(await response.json());
      if (signal.aborted || !parsed.success) return null;
      const { data } = parsed;
      return Object.entries(locator).every(
        ([key, value]) => Reflect.get(data, key) === value,
      )
        ? data
        : null;
    } catch {
      return null;
    } finally {
      if (opening === controller) opening = null;
    }
  };

  return {
    transport: Object.assign(transport, { reset }) satisfies AssistantTransport,
    loadSource,
    reset,
  };
}
