import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  AssistantBrowserStreamError,
  readAssistantBrowserStream,
  type AssistantBrowserEvent,
} from "../../lib/agent/stream/browser";
import type { AssistantResult } from "./results";
import type { AssistantSubmission, AssistantTransport } from "./submission";

type Progress = Extract<AssistantBrowserEvent, { type: "progress" }>["step"];
type Interruption = "cancelled" | "timeout" | "invalid_stream" | "unavailable";

type RequestState =
  | { kind: "idle" }
  | { kind: "running"; step?: Progress }
  | { kind: "result"; result: AssistantResult }
  | { kind: "interrupted"; reason: Interruption };

const requestDeadlineMs = 60_000;

export function useAssistantRequest(transport: AssistantTransport) {
  const [state, setState] = useState<RequestState>({ kind: "idle" });
  const active = useRef<{
    controller: AbortController;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  const abort = useCallback(() => {
    const request = active.current;
    if (!request) return;
    active.current = null;
    clearTimeout(request.timer);
    request.controller.abort();
  }, []);

  const resetTransport = transport.reset;
  useLayoutEffect(
    () => () => {
      abort();
      resetTransport?.();
    },
    [abort, resetTransport],
  );

  function clear() {
    abort();
    resetTransport?.();
    setState({ kind: "idle" });
  }

  function cancel() {
    abort();
    resetTransport?.();
    setState({ kind: "interrupted", reason: "cancelled" });
  }

  function start(submission: AssistantSubmission) {
    if (active.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    const isActive = () => active.current?.controller === controller;
    const timer = setTimeout(() => {
      if (!isActive()) return;
      abort();
      setState({ kind: "interrupted", reason: "timeout" });
    }, requestDeadlineMs);

    active.current = { controller, timer };
    setState({ kind: "running" });

    async function consume() {
      try {
        const body = await transport(structuredClone(submission), signal);
        if (!isActive()) {
          await body.cancel().catch(() => {});
          return;
        }
        for await (const event of readAssistantBrowserStream(body, signal)) {
          if (!isActive()) break;
          if (event.type === "progress") {
            setState({ kind: "running", step: event.step });
          } else {
            setState({ kind: "result", result: event.result });
          }
        }
      } catch (error) {
        if (!isActive()) return;
        setState({
          kind: "interrupted",
          reason:
            error instanceof AssistantBrowserStreamError
              ? error.code
              : "unavailable",
        });
      } finally {
        clearTimeout(timer);
        if (isActive()) active.current = null;
      }
    }

    void consume();
  }

  return { state, start, cancel, clear };
}
