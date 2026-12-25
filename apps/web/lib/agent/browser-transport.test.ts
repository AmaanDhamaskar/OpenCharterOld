import { afterEach, expect, it, vi } from "vitest";
import type { AssistantSubmission } from "../../components/agent/submission.ts";
import { createAssistantBrowserTransport } from "./browser-transport.ts";
import { assistantResultReferenceHeader } from "./source/protocol.ts";
import {
  encodeAssistantBrowserFrame,
  readAssistantBrowserStream,
  type AssistantBrowserEvent,
} from "./stream/browser.ts";

const submission: AssistantSubmission = {
  workspace: "compliance",
  command: { task: "compliance_obligations", question: "Which item is due?" },
  complianceSelection: { kind: "list" },
};
const id = "00000000-0000-4000-8000-000000000001";
const firstReference = "a".repeat(43);
const secondReference = "b".repeat(43);
const locator = { kind: "obligation", obligationId: id, revision: 1 } as const;
const display = {
  ...locator,
  dueOn: "2026-12-31",
  status: "open",
  title: "Fictional obligation",
  ruleReference: "Fictional rule",
};
const accepted = { type: "progress", step: "accepted" } as const;
const final = {
  type: "final",
  result: {
    kind: "obligations_answer",
    obligations: [
      {
        obligationId: id,
        revision: 1,
        status: "open",
        title: display.title,
        dueOn: display.dueOn,
      },
    ],
  },
} satisfies AssistantBrowserEvent;
const encoder = new TextEncoder();

function response(
  reference = firstReference,
  options: { wait?: boolean; malformed?: boolean } = {},
) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(output) {
      controller = output;
      output.enqueue(encodeAssistantBrowserFrame(id, 0, accepted));
      output.enqueue(encodeAssistantBrowserFrame(id, 1, final));
      if (options.malformed) output.enqueue(encoder.encode("extra\n"));
      if (!options.wait) output.close();
    },
    cancel,
  });
  return {
    value: new Response(body, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        [assistantResultReferenceHeader]: reference,
      },
    }),
    close: () => controller.close(),
    cancel,
  };
}

async function collect(body: ReadableStream<Uint8Array>) {
  const events: AssistantBrowserEvent[] = [];
  for await (const event of readAssistantBrowserStream(body)) {
    events.push(event);
  }
  return events;
}

function delayedResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

const signal = () => new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

it.each([
  [401, "unauthenticated"],
  [403, "forbidden"],
] as const)(
  "delivers a fixed terminal denial for HTTP %s",
  async (status, code) => {
    const denied = Response.json({ code }, { status });
    const fetch = vi.fn().mockResolvedValue(denied);
    vi.stubGlobal("fetch", fetch);
    const { transport, loadSource } = createAssistantBrowserTransport();

    expect(await collect(await transport(submission, signal()))).toEqual([
      { type: "final", result: { kind: "failure", code: "denied" } },
    ]);
    expect(await loadSource(locator, signal())).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
  },
);

it.each([
  [401, { code: "forbidden" }],
  [403, { code: "unauthenticated" }],
  [403, { code: "forbidden", details: "private fixture" }],
  [503, { code: "forbidden" }],
] as const)("rejects an unrecognized HTTP %s result", async (status, error) => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json(error, { status })),
  );
  const { transport } = createAssistantBrowserTransport();
  await expect(transport(submission, signal())).rejects.toThrow(
    "Assistant response unavailable",
  );
});

it("publishes the reference only after the broker's clean EOF", async () => {
  const pending = response(firstReference, { wait: true });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(pending.value)
    .mockResolvedValueOnce(Response.json(display));
  vi.stubGlobal("fetch", fetch);
  const { transport, loadSource } = createAssistantBrowserTransport();

  const body = await transport(submission, signal());
  const reader = readAssistantBrowserStream(body);
  expect(await reader.next()).toEqual({ done: false, value: accepted });
  const answer = reader.next();
  expect(await loadSource(locator, signal())).toBeNull();
  expect(fetch).toHaveBeenCalledOnce();

  pending.close();
  expect(await answer).toEqual({ done: false, value: final });
  expect(await loadSource(locator, signal())).toEqual(display);
  const [[brokerPath, brokerInit], [sourcePath, sourceInit]] = fetch.mock.calls;
  expect(brokerPath).toBe("/api/agent");
  expect(JSON.parse(brokerInit.body)).toEqual(submission);
  expect(sourcePath).toBe("/api/agent/source");
  expect(JSON.parse(sourceInit.body)).toEqual({
    reference: firstReference,
    locator,
  });
  for (const init of [brokerInit, sourceInit]) {
    expect(init).toMatchObject({
      method: "POST",
      cache: "no-store",
      mode: "same-origin",
      credentials: "same-origin",
      redirect: "error",
    });
  }
});

it("discards a prior reference as soon as a new submission starts", async () => {
  const malformed = response(secondReference, { malformed: true });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(response().value)
    .mockResolvedValueOnce(malformed.value);
  vi.stubGlobal("fetch", fetch);
  const { transport, loadSource } = createAssistantBrowserTransport();
  await collect(await transport(submission, signal()));
  const pending = transport(submission, signal());
  expect(await loadSource(locator, signal())).toBeNull();
  await expect(collect(await pending)).rejects.toMatchObject({
    code: "invalid_stream",
  });
  expect(await loadSource(locator, signal())).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("cancels a buffered final when changing context", async () => {
  const pending = response(firstReference, { wait: true });
  const fetch = vi.fn().mockResolvedValue(pending.value);
  vi.stubGlobal("fetch", fetch);
  const { transport, reset, loadSource } = createAssistantBrowserTransport();
  const reader = readAssistantBrowserStream(
    await transport(submission, signal()),
  );
  await reader.next();
  const answer = reader.next();
  reset();
  await expect(answer).rejects.toMatchObject({ code: "invalid_stream" });
  expect(pending.cancel).toHaveBeenCalledOnce();
  expect(await loadSource(locator, signal())).toBeNull();
  expect(fetch).toHaveBeenCalledOnce();
});

it("does not revive a superseded response that resolves after the new answer", async () => {
  const late = delayedResponse();
  const fetch = vi
    .fn()
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(response(secondReference).value)
    .mockResolvedValueOnce(Response.json(display));
  vi.stubGlobal("fetch", fetch);
  const { transport, loadSource } = createAssistantBrowserTransport();
  const stale = transport(submission, signal());
  await collect(await transport(submission, signal()));
  const oldResponse = response(firstReference, { wait: true });
  late.resolve(oldResponse.value);
  await expect(stale).rejects.toMatchObject({ name: "AbortError" });
  expect(oldResponse.cancel).toHaveBeenCalledOnce();
  expect(await loadSource(locator, signal())).toEqual(display);
  expect(JSON.parse(fetch.mock.calls[2]![1].body)).toMatchObject({
    reference: secondReference,
  });
});

it("cancels overlapping source requests and discards responses after reset", async () => {
  const first = delayedResponse();
  const second = delayedResponse();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(response().value)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  vi.stubGlobal("fetch", fetch);
  const { transport, loadSource, reset } = createAssistantBrowserTransport();
  await collect(await transport(submission, signal()));
  const stale = loadSource(locator, signal());
  const current = loadSource(locator, signal());

  expect(fetch.mock.calls[1]![1].signal.aborted).toBe(true);
  first.resolve(Response.json(display));
  expect(await stale).toBeNull();
  reset();
  expect(fetch.mock.calls[2]![1].signal.aborted).toBe(true);
  second.resolve(Response.json(display));
  expect(await current).toBeNull();
  expect(await loadSource(locator, signal())).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("discards a response for a different source and respects cancellation", async () => {
  const late = delayedResponse();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(response().value)
    .mockResolvedValueOnce(Response.json({ ...display, revision: 2 }))
    .mockReturnValueOnce(late.promise);
  vi.stubGlobal("fetch", fetch);
  const { transport, loadSource } = createAssistantBrowserTransport();
  await collect(await transport(submission, signal()));
  expect(await loadSource(locator, signal())).toBeNull();
  const click = new AbortController();
  const opened = loadSource(locator, click.signal);
  click.abort();
  expect(fetch.mock.calls[2]![1].signal.aborted).toBe(true);
  late.resolve(Response.json(display));
  expect(await opened).toBeNull();
});
