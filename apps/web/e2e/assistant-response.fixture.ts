import type { Response } from "@playwright/test";
import { readAssistantBrowserStream } from "../lib/agent/stream/browser";
import { expect } from "./auth.fixture";

export async function expectAssistantReply(
  response: Response,
  result: "vault_answer" | "ledger_answer" | "pending_action",
  readHistory: () => string,
) {
  expect(response.status(), readHistory()).toBe(200);
  const bytes = new Uint8Array(await response.body());
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  const steps = [];
  for await (const event of readAssistantBrowserStream(body)) {
    steps.push(
      event.type === "progress"
        ? event.step
        : event.result.kind === "failure"
          ? event.result.code
          : event.result.kind,
    );
  }
  // Closure pauses at a durable proposal. The read graphs emit more progress.
  const expected =
    result === "pending_action"
      ? ["accepted", result]
      : ["accepted", "working", "verifying", result];
  expect(steps, readHistory()).toEqual(expected);
}
