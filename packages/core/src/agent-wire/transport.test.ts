import { describe, expect, it, vi } from "vitest";
import {
  agentWireLimits,
  encodeAgentFrame,
  encodeAgentRequest,
  parseAgentRequest,
  readAgentStream,
  type AgentWireEvent,
  type AgentWireRequest,
} from "../index.ts";

const bytes = (value: string) => new TextEncoder().encode(value);
const id = (digit: string) => digit.repeat(8) + "-0000-4000-8000-000000000000";
const request = {
  version: 1,
  binding: {
    runId: id("1"),
    requestId: id("2"),
    run: {
      kind: "interactive",
      companyId: id("3"),
      userId: id("4"),
      membershipId: id("5"),
      membershipUpdatedAt: "2026-12-01T00:00:00.000001Z",
      task: "vault_read",
      workspace: "equity",
    },
  },
  command: {
    task: "vault_read",
    question: "Find the fixture",
    output: "answer",
  },
} satisfies AgentWireRequest;
const quote = "<b>🦉 café</b>";
const answer = {
  type: "final",
  result: {
    kind: "vault_answer",
    vault: {
      original: [
        {
          documentId: id("6"),
          versionId: id("7"),
          title: "Fictional source",
          page: 1,
          quote,
          start: 2,
          end: 2 + quote.length,
          occurrence: 1,
        },
      ],
      reviewed: [],
    },
  },
} satisfies AgentWireEvent;
const accepted = { type: "progress", step: "accepted" } as const;
const working = { type: "progress", step: "working" } as const;
const failure = {
  type: "final",
  result: { kind: "failure", code: "denied" },
} as const;

function rawFrame(
  sequence: number,
  event: unknown,
  binding: AgentWireRequest["binding"] = request.binding,
) {
  return bytes(JSON.stringify({ version: 1, binding, sequence, event }) + "\n");
}

function source(...chunks: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

async function collect(...chunks: Uint8Array[]) {
  const events = [];
  for await (const event of readAgentStream(source(...chunks), request)) {
    events.push(event);
  }
  return events;
}

describe("private assistant wire v1", () => {
  it("round-trips a request and split UTF-8", async () => {
    expect(parseAgentRequest(encodeAgentRequest(request)!)).toEqual(request);
    const frame = encodeAgentFrame(request, 1, answer)!;
    const chunks = Array.from(frame, (byte) => Uint8Array.of(byte));
    expect(await collect(rawFrame(0, accepted), ...chunks)).toEqual([
      accepted,
      answer,
    ]);
    expect(await collect(rawFrame(0, failure))).toEqual([failure]);
  });

  it("rejects malformed or unauthorized request shapes", () => {
    const json = JSON.stringify(request);
    for (const input of [
      json.slice(0, -1),
      json.replace('"version":1', '"version":1,"version":1'),
      json.replace('"version":1', '"version":1,"__proto__":{}'),
      json.replace('"kind":"interactive"', '"kind":"scheduled"'),
      json.replace('"workspace":"equity"', '"workspace":"unknown"'),
      json.replace('"output":"answer"', '"output":"answer","tool":"send"'),
      json.replace(
        '"question":"Find the fixture"',
        '"question":{"companyId":"other"}',
      ),
      json.replace(
        '"command":{"task":"vault_read"',
        '"command":{"task":"equity_simulation"',
      ),
    ]) {
      expect(parseAgentRequest(bytes(input))).toBeUndefined();
    }
    const oversized = new Uint8Array(agentWireLimits.requestBytes + 1);
    expect(parseAgentRequest(oversized)).toBeUndefined();
  });

  it("rejects invalid framing and order", async () => {
    const start = rawFrame(0, accepted);
    const terminal = rawFrame(1, answer);
    for (const chunks of [
      [],
      [start],
      [rawFrame(0, answer)],
      [start, rawFrame(2, answer)],
      [start, rawFrame(1, accepted), rawFrame(2, answer)],
      [start, rawFrame(1, working), rawFrame(2, accepted), rawFrame(3, answer)],
      [start, terminal, rawFrame(2, failure)],
      [start, terminal, bytes(" ")],
      [start, terminal.subarray(0, terminal.length - 1)],
      [start, bytes("{\n")],
      [start, Uint8Array.of(0xc0, 0x80, 10)],
      [start, new Uint8Array(agentWireLimits.frameBytes + 1)],
      [new Uint8Array(agentWireLimits.streamBytes + 1)],
    ]) {
      await expect(collect(...chunks)).rejects.toMatchObject({
        code: "invalid_stream",
      });
    }
  });

  it("rejects forged bindings and unsafe payloads", async () => {
    const binding = request.binding;
    for (const other of [
      { ...binding, runId: id("8") },
      { ...binding, requestId: id("8") },
      { ...binding, run: { ...binding.run, workspace: "compliance" as const } },
      { ...binding, run: { ...binding.run, companyId: id("8") } },
      { ...binding, run: { ...binding.run, userId: id("8") } },
      { ...binding, run: { ...binding.run, membershipId: id("8") } },
      {
        ...binding,
        run: {
          ...binding.run,
          membershipUpdatedAt: "2026-12-01T00:00:00.000002Z",
        },
      },
    ]) {
      const attempt = collect(
        rawFrame(0, accepted),
        rawFrame(1, answer, other),
      );
      await expect(attempt).rejects.toThrow("invalid_stream");
    }
    for (const result of [
      { kind: "pending_action", effect: "close_obligation" },
      { kind: "exec", tool: "send" },
      { kind: "failure", code: "unavailable", providerError: "fixture error" },
      { ...answer.result, html: quote },
      {
        ...answer.result,
        vault: {
          original: [
            {
              ...answer.result.vault.original[0],
              url: "https://example.invalid",
            },
          ],
          reviewed: [],
        },
      },
    ]) {
      const attempt = collect(
        rawFrame(0, accepted),
        rawFrame(1, { type: "final", result }),
      );
      await expect(attempt).rejects.toThrow("invalid_stream");
    }
  });

  it("pins a ledger answer to the selected record", () => {
    const selected = {
      revision: "15",
      asOf: "2026-12-01",
      question: { kind: "holder", id: "fictional-holder" },
    } as const;
    const ledgerRequest = {
      ...request,
      binding: {
        ...request.binding,
        run: { ...request.binding.run, task: "equity_cap_table" },
      },
      command: { task: "equity_cap_table", ...selected, output: "answer" },
    } satisfies AgentWireRequest;
    const frame = {
      type: "final",
      result: {
        kind: "ledger_answer",
        ledger: {
          question: selected.question,
          value: { unit: "shares", shares: "10000000" },
          evidence: {
            companyId: request.binding.run.companyId,
            revision: selected.revision,
            asOf: selected.asOf,
            lines: [
              {
                rowId: id("7"),
                ocfId: "fictional-share-row",
                objectType: "TX_STOCK_ISSUANCE",
                postedRevision: "14",
                position: 1,
                kind: "answer",
              },
            ],
          },
        },
      },
    } satisfies AgentWireEvent;
    expect(encodeAgentFrame(ledgerRequest, 1, frame)).toBeDefined();
    expect(encodeAgentFrame(request, 1, frame)).toBeUndefined();
    expect(
      encodeAgentFrame(ledgerRequest, 1, {
        type: "final",
        result: {
          kind: "ledger_answer",
          ledger: {
            ...frame.result.ledger,
            question: { kind: "holder", id: "unselected-holder" },
          },
        },
      }),
    ).toBeUndefined();
  });

  it("pins a pending receipt to the deliberate selection", async () => {
    const selection = {
      obligationId: id("8"),
      obligationRevision: 2,
      evidence: { document_id: id("6"), document_version_id: id("7") },
    };
    const closure = {
      ...request,
      binding: {
        ...request.binding,
        run: {
          ...request.binding.run,
          task: "compliance_close",
          workspace: "compliance",
        },
      },
      command: { task: "compliance_close", ...selection },
    } satisfies AgentWireRequest;
    const result = {
      ...selection,
      kind: "pending_action",
      actionId: id("9"),
      effect: "close_obligation",
      proposedAt: "2026-12-01T00:00:00.000001Z",
      expiresAt: "2026-12-02T00:00:00.000001Z",
    } as const;
    expect(parseAgentRequest(encodeAgentRequest(closure)!)).toEqual(closure);
    const final = { type: "final", result } as const;
    expect(encodeAgentFrame(closure, 1, final)).toBeDefined();
    expect(encodeAgentFrame(request, 1, final)).toBeUndefined();
    expect(
      encodeAgentFrame(closure, 1, {
        type: "final",
        result: { ...result, obligationRevision: 3 },
      }),
    ).toBeUndefined();
  });

  it("withholds the terminal result on abort", async () => {
    const abort = new AbortController();
    const cancel = vi.fn();
    const parts = [rawFrame(0, accepted), rawFrame(1, answer)];
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          const part = parts.shift();
          if (part) controller.enqueue(part);
          else abort.abort("private fixture reason");
        },
        cancel,
      },
      { highWaterMark: 0 },
    );
    const output = readAgentStream(stream, request, abort.signal);
    expect(await output.next()).toEqual({ done: false, value: accepted });
    await expect(output.next()).rejects.toMatchObject({
      code: "cancelled",
      message: "cancelled",
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
  });
});
