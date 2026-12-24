import { describe, expect, it, vi } from "vitest";
import { assistantBrowserLimits } from "@opencharter/core/agent-browser-events";
import {
  agentRunRequestSchema,
  encodeAgentFrame,
  type AgentWireEvent,
  type AgentWireRequest,
} from "@opencharter/core";
import {
  readAssistantBrowserStream,
  type AssistantBrowserEvent,
} from "./browser.ts";
import { projectAssistantBrowserStream } from "./server.ts";

vi.mock("server-only", () => ({}));

type Command = AgentWireRequest["command"];
type PrivateResult = Extract<AgentWireEvent, { type: "final" }>["result"];
type PublicResult = Extract<AssistantBrowserEvent, { type: "final" }>["result"];

const bytes = (text: string) => new TextEncoder().encode(text);
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const accepted = { type: "progress", step: "accepted" } as const;
const verifying = { type: "progress", step: "verifying" } as const;
const denied = { kind: "failure", code: "denied" } as const;
const day = "2026-12-01";
const ledgerAnswer = {
  task: "equity_cap_table",
  revision: "3",
  asOf: day,
  question: { kind: "fully_diluted" },
  output: "answer",
} as const;
const vaultAnswer = {
  task: "vault_read",
  question: "Find the fictional record",
  output: "answer",
} as const;

function request(command: Command): AgentWireRequest {
  return {
    version: 1,
    binding: {
      runId: id(1),
      requestId: id(2),
      run: agentRunRequestSchema.parse({
        companyId: id(3),
        userId: id(4),
        membershipId: id(5),
        membershipUpdatedAt: "2026-12-01T00:00:00.000001Z",
        workspace: command.task.startsWith("compliance_")
          ? "compliance"
          : "equity",
        task: command.task,
        kind: "interactive",
      }),
    },
    command,
  };
}

function final<T extends PrivateResult | PublicResult>(result: T) {
  return { type: "final", result } as const;
}

function source(...chunks: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

function privateFrame(
  expected: AgentWireRequest,
  sequence: number,
  event: AgentWireEvent,
) {
  const frame = encodeAgentFrame(expected, sequence, event);
  if (!frame) throw new Error("Invalid private fixture");
  return frame;
}

function publicFrame(sequence: number, event: unknown, streamId = id(90)) {
  const frame = { version: 1, streamId, sequence, event };
  return bytes(JSON.stringify(frame) + "\n");
}

async function consume(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
) {
  const events: AssistantBrowserEvent[] = [];
  for await (const event of readAssistantBrowserStream(stream, signal)) {
    events.push(event);
  }
  return events;
}

const ledger = {
  question: ledgerAnswer.question,
  value: {
    unit: "common-equivalent shares",
    shares: "9007199254740993/7",
    basisClassId: " Class A ",
  },
  evidence: {
    revision: "3",
    asOf: day,
    lines: [
      {
        rowId: id(6),
        ocfId: "🦉 fictional issuance",
        objectType: "TX_STOCK_ISSUANCE",
        postedRevision: "3",
        position: 8,
        kind: "answer",
      },
    ],
  },
} as const;
const publicLedger = {
  ...ledger,
  evidence: { ...ledger.evidence, lines: [...ledger.evidence.lines] },
};
const privateLedger = {
  ...publicLedger,
  evidence: { ...publicLedger.evidence, companyId: id(3) },
};

const hostile = '<img src=x onerror="send()">🦉 javascript:alert(1)';
const document = { documentId: id(7), versionId: id(8), title: "\u00a0" };
const first = {
  ...document,
  page: 1,
  start: 2,
  end: 2 + hostile.length,
  quote: hostile,
};
const second = {
  ...document,
  page: 17,
  start: 30,
  end: 32,
  quote: "🦉",
};
const quoteStart = first.start + hostile.indexOf("javascript");
const vault = {
  original: [first, second],
  reviewed: [
    {
      ...first,
      start: quoteStart,
      end: quoteStart + "javascript".length,
      quote: "javascript",
      field: "party" as const,
      decisionId: id(9),
      action: "confirm" as const,
      reviewedValue: "javascript",
    },
  ],
};
const closure = {
  task: "compliance_close",
  obligationId: id(10),
  obligationRevision: 3,
  evidence: { document_id: document.documentId, document_version_id: id(8) },
} as const;
const financing = {
  kind: "financing_draft",
  requiresConfirmation: true,
  proposal: {
    cash: "100.50",
    valuation: null,
    valuationBasis: null,
    poolKind: "minimum",
    poolValue: "5",
    poolTiming: "pre-money",
    leadCash: null,
  },
} as const;
const obligations = {
  kind: "obligations_answer",
  obligations: [
    {
      obligationId: closure.obligationId,
      revision: 3,
      title: hostile,
      dueOn: day,
      status: "open",
    },
  ],
} satisfies PublicResult;
const pending = {
  kind: "pending_action",
  actionId: id(11),
  effect: "close_obligation",
  obligationId: closure.obligationId,
  obligationRevision: closure.obligationRevision,
  evidence: closure.evidence,
  proposedAt: "2026-12-01T00:00:00.000001Z",
  expiresAt: "2026-12-02T00:00:00.000001Z",
} as const;
const partial = {
  kind: "incomplete",
  reason: "partial_record",
  vault,
} as const;
const vaultDraft = {
  kind: "record_draft",
  ledger: null,
  vault,
  partialSearch: true,
} as const;
const ledgerDraft = {
  kind: "record_draft",
  ledger: privateLedger,
  vault: null,
  partialSearch: false,
} as const;

const outcomes = [
  {
    name: "exact ledger fractions and posting references",
    command: ledgerAnswer,
    incoming: { kind: "ledger_answer", ledger: privateLedger },
    outgoing: { kind: "ledger_answer", ledger: publicLedger },
  },
  {
    name: "sparse UTF-16 vault evidence and literal hostile text",
    command: vaultAnswer,
    incoming: { kind: "vault_answer", vault },
    outgoing: { kind: "vault_answer", vault },
  },
  {
    name: "obligation facts",
    command: { task: "compliance_obligations", question: "Fictional facts" },
    incoming: obligations,
    outgoing: obligations,
  },
  {
    name: "record draft with a private ledger",
    command: { ...ledgerAnswer, output: "record_summary" },
    incoming: ledgerDraft,
    outgoing: { ...ledgerDraft, ledger: publicLedger },
  },
  {
    name: "partial vault draft",
    command: { ...vaultAnswer, output: "record_summary" },
    incoming: vaultDraft,
    outgoing: vaultDraft,
  },
  {
    name: "financing draft that requires confirmation",
    command: { task: "equity_simulation", question: "Fictional financing" },
    incoming: financing,
    outgoing: financing,
  },
  {
    name: "pending approval with an exact closure receipt",
    command: closure,
    incoming: pending,
    outgoing: pending,
  },
  {
    name: "incomplete result with authorized evidence",
    command: vaultAnswer,
    incoming: partial,
    outgoing: partial,
  },
  {
    name: "incomplete result without evidence",
    command: vaultAnswer,
    incoming: { kind: "incomplete", reason: "missing_evidence" },
    outgoing: { kind: "incomplete", reason: "missing_evidence" },
  },
  {
    name: "fixed failure",
    command: vaultAnswer,
    incoming: denied,
    outgoing: denied,
  },
] satisfies {
  name: string;
  command: Command;
  incoming: PrivateResult;
  outgoing: PublicResult;
}[];

describe("assistant projection", () => {
  it.each(outcomes)(
    "projects $name",
    async ({ command, incoming, outgoing }) => {
      const expected = request(command);
      const upstream = source(
        privateFrame(expected, 0, accepted),
        privateFrame(expected, 1, verifying),
        privateFrame(expected, 2, final(incoming)),
      );
      const recheck = vi.fn(() => true);
      const [browser, wire] = projectAssistantBrowserStream(
        upstream,
        expected,
        recheck,
      ).tee();

      await expect(consume(browser)).resolves.toEqual([
        accepted,
        verifying,
        final(outgoing),
      ]);
      const text = await new Response(wire).text();
      for (const forbidden of [
        "binding",
        "requestId",
        "runId",
        "companyId",
        "userId",
        "membershipId",
        "membershipUpdatedAt",
        "workspace",
        "command",
        ...[1, 2, 3, 4, 5].map(id),
      ]) {
        expect(text).not.toContain(forbidden);
      }
      if (incoming.kind === "failure") {
        expect(recheck).not.toHaveBeenCalled();
      } else {
        expect(recheck).toHaveBeenCalledTimes(1);
        expect(recheck).toHaveBeenCalledWith(incoming, expect.any(AbortSignal));
      }
    },
  );

  it("checks access after private EOF and withholds denied data", async () => {
    const expected = request(vaultAnswer);
    let worker!: ReadableStreamDefaultController<Uint8Array>;
    let waitingForEof!: () => void;
    let denyAccess!: () => void;
    let announceCheck!: () => void;
    const boundary = new Promise<void>((resolve) => {
      waitingForEof = resolve;
    });
    const upstream = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          worker = controller;
        },
        pull: waitingForEof,
      },
      { highWaterMark: 0 },
    );
    const access = new Promise<boolean>((resolve) => {
      denyAccess = () => resolve(false);
    });
    const checkStarted = new Promise<void>((resolve) => {
      announceCheck = resolve;
    });
    const recheck = vi.fn(() => {
      announceCheck();
      return access;
    });
    const browser = projectAssistantBrowserStream(upstream, expected, recheck);
    const events = readAssistantBrowserStream(browser);
    worker.enqueue(privateFrame(expected, 0, accepted));
    worker.enqueue(privateFrame(expected, 1, final(partial)));
    await expect(events.next()).resolves.toEqual({
      done: false,
      value: accepted,
    });
    const outcome = events.next();
    await boundary;
    expect(recheck).not.toHaveBeenCalled();
    worker.close();
    await checkStarted;
    const delivered = vi.fn();
    void outcome.then(delivered);
    await Promise.resolve();
    expect(delivered).not.toHaveBeenCalled();
    denyAccess();
    await expect(outcome).resolves.toEqual({
      done: false,
      value: final(denied),
    });
    expect(recheck).toHaveBeenCalledTimes(1);
    await expect(events.next()).resolves.toMatchObject({ done: true });
  });

  it("redacts an access-check exception", async () => {
    const expected = request(vaultAnswer);
    const upstream = source(
      privateFrame(expected, 0, accepted),
      privateFrame(expected, 1, final(partial)),
    );
    const browser = projectAssistantBrowserStream(upstream, expected, () => {
      throw new Error("fictional diagnostic");
    });
    await expect(consume(browser)).resolves.toEqual([
      accepted,
      final({ kind: "failure", code: "unavailable" }),
    ]);
  });

  it.each(["mixed binding", "duplicate final", "wrong locator"] as const)(
    "withholds a private response with a %s",
    async (reason) => {
      const expected = request(closure);
      const reply = privateFrame(expected, 1, final(pending));
      const { binding } = expected;
      const otherBinding = { ...binding, runId: id(12) };
      const wrongLocator = {
        ...pending,
        evidence: { ...pending.evidence, document_version_id: id(12) },
      };
      const frames =
        reason === "duplicate final"
          ? [reply, reply]
          : [
              bytes(
                JSON.stringify({
                  version: 1,
                  binding: reason === "mixed binding" ? otherBinding : binding,
                  sequence: 1,
                  event: final(
                    reason === "wrong locator" ? wrongLocator : pending,
                  ),
                }) + "\n",
              ),
            ];
      const recheck = vi.fn(() => true);
      const browser = projectAssistantBrowserStream(
        source(privateFrame(expected, 0, accepted), ...frames),
        expected,
        recheck,
      );
      await expect(consume(browser)).rejects.toMatchObject({
        code: "invalid_stream",
      });
      expect(recheck).not.toHaveBeenCalled();
    },
  );

  it("cancels the worker when the browser abandons the stream", async () => {
    const expected = request(vaultAnswer);
    const cancel = vi.fn();
    const upstream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(privateFrame(expected, 0, accepted));
      },
      cancel,
    });
    const recheck = vi.fn(() => true);
    const browser = projectAssistantBrowserStream(upstream, expected, recheck);
    const events = readAssistantBrowserStream(browser);
    await expect(events.next()).resolves.toMatchObject({ value: accepted });
    await events.return(undefined);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(recheck).not.toHaveBeenCalled();
  });
});

describe("browser stream", () => {
  const progress = publicFrame(0, accepted);
  const answer = publicFrame(1, final(partial));
  const noncanonical = new TextDecoder()
    .decode(progress)
    .replace('{"version":1,', '{"version":1,"version":1,');
  const privateProgress = privateFrame(request(vaultAnswer), 0, accepted);

  it("validates UTF-8 split at every byte of a citation", async () => {
    const chunks = Array.from(answer, (byte) => Uint8Array.of(byte));
    await expect(consume(source(progress, ...chunks))).resolves.toEqual([
      accepted,
      final(partial),
    ]);
  });

  it("accepts a failure before progress", async () => {
    const stream = source(publicFrame(0, final(denied)));
    await expect(consume(stream)).resolves.toEqual([final(denied)]);
  });

  const invalid = [
    ["empty", []],
    ["empty chunk", [new Uint8Array()]],
    ["missing terminal frame", [progress]],
    ["truncated terminal frame", [progress, answer.subarray(0, -1)]],
    ["duplicate terminal frame", [progress, answer, answer]],
    ["trailing bytes", [progress, answer, bytes(" ")]],
    ["mixed IDs", [progress, publicFrame(1, final(partial), id(91))]],
    ["skipped sequence", [progress, publicFrame(2, final(partial))]],
    ["progress before accepted", [publicFrame(0, verifying), answer]],
    [
      "duplicate progress",
      [progress, publicFrame(1, accepted), publicFrame(2, final(denied))],
    ],
    ["successful final before progress", [publicFrame(0, final(partial))]],
    ["invalid UTF-8", [progress, Uint8Array.of(0xc3, 0x28, 10)]],
    ["UTF-8 BOM", [bytes("\ufeff"), progress, answer]],
    ["malformed JSON", [progress, bytes('{"sequence":\n')]],
    ["duplicate JSON member", [bytes(noncanonical), answer]],
    ["private frame", [privateProgress, answer]],
    [
      "oversized frame",
      [progress, new Uint8Array(assistantBrowserLimits.frameBytes + 1)],
    ],
    [
      "oversized stream",
      [new Uint8Array(assistantBrowserLimits.streamBytes + 1)],
    ],
  ] satisfies [string, Uint8Array[]][];

  it.each(invalid)("rejects %s", async (_case, chunks) => {
    const seen: AssistantBrowserEvent[] = [];
    try {
      for await (const event of readAssistantBrowserStream(source(...chunks))) {
        seen.push(event);
      }
      throw new Error("Expected invalid_stream");
    } catch (error) {
      expect(error).toMatchObject({ code: "invalid_stream" });
    }
    expect(seen.every((event) => event.type === "progress")).toBe(true);
  });

  it.each([
    { ...first, href: "javascript:alert(1)" },
    { ...first, start: first.start + 1 },
    { ...first, versionId: "unknown-version" },
    { ...first, occurrence: 3 },
  ])("rejects an invalid citation locator", async (forged) => {
    const event = final({
      ...partial,
      vault: { ...vault, original: [forged, second] },
    });
    await expect(
      consume(source(progress, publicFrame(1, event))),
    ).rejects.toMatchObject({ code: "invalid_stream" });
  });

  it.each([
    { kind: "ledger_answer", ledger: privateLedger },
    { ...financing, requiresConfirmation: false },
    { ...vaultDraft, ledger: publicLedger },
    { ...partial, reason: "unsupported" },
    { ...denied, vault },
    { ...pending, expiresAt: pending.proposedAt },
  ])("rejects a private or inconsistent terminal result", async (result) => {
    await expect(
      consume(source(progress, publicFrame(1, { type: "final", result }))),
    ).rejects.toMatchObject({ code: "invalid_stream" });
  });

  it("withholds a buffered final if cancelled before EOF", async () => {
    const cancellation = new AbortController();
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(progress);
        controller.enqueue(answer);
      },
      cancel,
    });
    const events = readAssistantBrowserStream(stream, cancellation.signal);
    await expect(events.next()).resolves.toMatchObject({ value: accepted });
    const outcome = events.next();
    cancellation.abort();
    await expect(outcome).rejects.toMatchObject({ code: "cancelled" });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(stream.locked).toBe(false);
  });
});
