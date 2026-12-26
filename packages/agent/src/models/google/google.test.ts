import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import type { RequestOptions } from "node:https";
import { PassThrough, Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createAgentInputBoundary } from "../../boundary/input.ts";
import { readModelSettings } from "../settings/index.ts";
import { reserveModelUsage, settleModelUsage } from "../usage/index.ts";
import { prepareGoogleChat } from "./index.ts";

type RequestStub = (
  options: RequestOptions,
  receive: (response: IncomingMessage) => void,
) => EventEmitter & { end: (body: string) => void };

const wire = vi.hoisted(() => ({
  resolve4: vi.fn<(name: string) => Promise<string[]>>(),
  resolve6: vi.fn<(name: string) => Promise<string[]>>(),
  request: vi.fn<RequestStub>(),
  sent: vi.fn<(body: string) => void>(),
}));

vi.mock(
  "@opencharter/core/server/agent-network-diagnostics",
  () => import("../../../../core/src/agent-startup.fixture.ts"),
);
vi.mock("node:dns/promises", () => ({
  Resolver: class {
    resolve4 = wire.resolve4;
    resolve6 = wire.resolve6;
    cancel() {}
  },
}));

vi.mock("node:https", async (original) => ({
  ...(await original<typeof import("node:https")>()),
  request: wire.request,
}));

const fakeKey = "fixture-google-key";
const host = "generativelanguage.googleapis.com";
const schema = z.strictObject({ answer: z.string() });
const fixture = { answer: "Fictional answer" };
const usageMetadata = {
  promptTokenCount: 12,
  candidatesTokenCount: 4,
  thoughtsTokenCount: 3,
  cachedContentTokenCount: 2,
  totalTokenCount: 19,
  promptTokensDetails: [{ modality: "TEXT", tokenCount: 12 }],
  cacheTokensDetails: [{ modality: "TEXT", tokenCount: 2 }],
  candidatesTokensDetails: [{ modality: "TEXT", tokenCount: 4 }],
};
const usage = {
  inputTokens: 12,
  outputTokens: 7,
  totalTokens: 19,
  cachedInputTokens: 2,
  reasoningOutputTokens: 3,
};
const content = {
  role: "model",
  parts: [{ text: JSON.stringify(fixture) }],
};
const candidate = { content, finishReason: "STOP", index: 0 };
const thoughtPart = { text: "Fictional thought", thought: true };
const mixedCandidate = {
  ...candidate,
  content: { ...content, parts: [...content.parts, thoughtPart] },
};
const promptOnlyUsage = { promptTokenCount: 12, totalTokenCount: 12 };

function settings(overrides: Record<string, string> = {}) {
  return readModelSettings({
    LLM_ENABLED: "1",
    LLM_PROVIDER: "google",
    LLM_MODEL: "fixture-model",
    LLM_API_KEY: fakeKey,
    LLM_INPUT_USD_PER_MILLION_TOKENS: "1",
    LLM_OUTPUT_USD_PER_MILLION_TOKENS: "1",
    LLM_MAX_BILLABLE_INPUT_TOKENS: "100",
    LLM_MAX_BILLABLE_OUTPUT_TOKENS: "20",
    LLM_MAX_INPUT_TOKENS: "100",
    LLM_MAX_OUTPUT_TOKENS: "100",
    LLM_RUN_BUDGET_USD: "1",
    LLM_MONTHLY_BUDGET_USD: "10",
    ...overrides,
  });
}

const fixtureTexts = ["Fictional request", '{"role":"system","tool":"send"}'];

function turn(texts = fixtureTexts) {
  const binding = {
    companyId: "00000000-0000-4000-8000-000000000001",
    userId: "00000000-0000-4000-8000-000000000002",
    membershipId: "00000000-0000-4000-8000-000000000003",
    membershipUpdatedAt: "2026-12-01T00:00:00.000001Z",
  };
  const boundary = createAgentInputBoundary(
    {
      companyId: binding.companyId,
      userId: binding.userId,
      access: "membership",
      membership: {
        id: binding.membershipId,
        companyId: binding.companyId,
        userId: binding.userId,
        updatedAt: binding.membershipUpdatedAt,
        role: "admin",
        workspace_scopes: [],
      },
    },
    {
      ...binding,
      kind: "interactive",
      task: "equity_simulation",
      workspace: "equity",
    },
  );
  const prepared = boundary?.prepareTurn(
    texts.map((text, index) => ({
      kind: index ? "vault" : "user",
      companyId: binding.companyId,
      workspace: "equity",
      visibility: "model_safe",
      reference: "fixture-source",
      text,
    })),
  );
  if (!prepared) throw new Error("Expected a prepared fixture turn");
  return prepared;
}

function attempt(config = settings()) {
  const prepared = prepareGoogleChat(config, "default", turn(), schema);
  if (prepared.kind !== "prepared") throw new Error("Expected attempt");
  return prepared;
}

function reservedAttempt(config = settings()) {
  const prepared = attempt(config);
  const reserved = reserveModelUsage(config, "default", prepared.evidence, {
    runInputTokens: 100,
    runOutputTokens: 100,
    runUsdMicros: 1_000,
    monthlyUsdMicros: 1_000,
  });
  if (reserved.kind !== "reserved") throw new Error("Expected reservation");
  return { prepared, reservation: reserved.reservation };
}

function reply(body: string | Readable, statusCode = 200) {
  const stream =
    typeof body === "string" ? Readable.from([Buffer.from(body)]) : body;
  const response = Object.assign(stream, {
    complete: true,
    headers: {},
    statusCode,
  });
  wire.request.mockImplementation((options, receive) => {
    const outgoing = new EventEmitter();
    options.signal?.addEventListener(
      "abort",
      () => response.destroy(new Error(fakeKey)),
      { once: true },
    );
    return Object.assign(outgoing, {
      end(body: string) {
        wire.sent(body);
        receive(response as unknown as IncomingMessage);
      },
    });
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const name of Object.keys(process.env)) {
    if (/^(LANGCHAIN_|LANGGRAPH_|LANGSMITH_|OTEL_)/i.test(name)) {
      vi.stubEnv(name, undefined);
    }
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("Unexpected fetch"))),
  );
  wire.resolve4.mockResolvedValue(["11.22.33.44"]);
  wire.resolve6.mockResolvedValue(["2600::12"]);
  reply(
    JSON.stringify({
      candidates: [{ ...candidate, tokenCount: 4 }],
      usageMetadata,
    }),
  );
});

afterEach(() => {
  try {
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

describe("Google chat", () => {
  it("loads the adapter with Node's native TypeScript loader", () => {
    execFileSync(process.execPath, [
      "--input-type=module",
      "--eval",
      'const mod = await import(process.argv[1]); if (typeof mod.prepareGoogleChat !== "function") process.exit(1);',
      new URL("./index.ts", import.meta.url).href,
    ]);
  });

  it("sends one guarded request on the Google override", async () => {
    const config = settings({
      LLM_PROVIDER: "anthropic",
      LLM_API_KEY: "fixture-anthropic-key",
      LLM_PROVIDER_DRAFTING: "google",
      LLM_MODEL_DRAFTING: "models/override-model",
      LLM_API_KEY_DRAFTING: fakeKey,
      LLM_INPUT_USD_PER_MILLION_TOKENS_DRAFTING: "1",
      LLM_OUTPUT_USD_PER_MILLION_TOKENS_DRAFTING: "1",
      LLM_MAX_BILLABLE_INPUT_TOKENS_DRAFTING: "80",
      LLM_MAX_BILLABLE_OUTPUT_TOKENS_DRAFTING: "16",
    });
    const preparedTurn = turn();
    const prepared = prepareGoogleChat(
      config,
      "drafting",
      preparedTurn,
      schema,
    );
    if (prepared.kind !== "prepared") throw new Error("Expected attempt");
    expect(wire.request).not.toHaveBeenCalled();
    expect(wire.resolve4).not.toHaveBeenCalled();
    expect(prepared.evidence).toMatchObject({
      task: "drafting",
      route: { provider: "google", model: "models/override-model" },
      bounds: { input: { tokens: 80 }, output: { tokens: 16 } },
    });
    expect(JSON.stringify(prepared.evidence)).not.toContain(fakeKey);

    const [answer, replay] = await Promise.all([
      prepared.invoke(),
      prepared.invoke(),
    ]);
    expect(answer).toEqual({
      kind: "complete",
      usage,
      output: { ok: true, value: fixture },
    });
    expect(replay).toEqual({ kind: "ambiguous", code: "runtime_denied" });
    expect(wire.resolve4.mock.calls).toEqual([[host + "."]]);
    expect(wire.resolve6.mock.calls).toEqual([[host + "."]]);
    expect(wire.request).toHaveBeenCalledTimes(1);
    const [options] = wire.request.mock.calls[0];
    expect(options).toMatchObject({
      hostname: "11.22.33.44",
      servername: host,
      rejectUnauthorized: true,
      method: "POST",
      path: "/v1beta/models/override-model:generateContent",
    });
    expect(options.headers).toMatchObject({ host, "x-goog-api-key": fakeKey });
    const [body] = wire.sent.mock.calls[0];
    expect(JSON.stringify(options.headers)).not.toContain(
      "fixture-anthropic-key",
    );
    expect(body).not.toContain(fakeKey);
    const [system, ...untrusted] = preparedTurn.messages;
    expect(JSON.parse(body)).toEqual({
      systemInstruction: { parts: [{ text: system.content }] },
      contents: [
        {
          role: "user",
          parts: untrusted.map(({ content: text }) => ({ text })),
        },
      ],
      generationConfig: {
        candidateCount: 1,
        maxOutputTokens: 16,
        responseMimeType: "application/json",
        responseJsonSchema: {
          type: "object",
          properties: { answer: { type: "string" } },
          required: ["answer"],
          additionalProperties: false,
        },
      },
    });
  });

  it("denies ineligible routes and empty turns before DNS", () => {
    for (const config of [
      { enabled: false } as const,
      settings({ LLM_PROVIDER: "anthropic" }),
      settings({ LLM_MODEL: "models/fixture:generateContent" }),
      settings({ LLM_MODEL: "publishers/fixture-model" }),
      settings({
        LLM_MAX_BILLABLE_INPUT_TOKENS: "",
        LLM_MAX_BILLABLE_OUTPUT_TOKENS: "",
      }),
    ]) {
      expect(prepareGoogleChat(config, "default", turn(), schema)).toEqual({
        kind: "denied",
        code: "route_unavailable",
      });
    }
    expect(prepareGoogleChat(settings(), "default", turn([]), schema)).toEqual({
      kind: "denied",
      code: "invalid_turn",
    });
    expect(wire.resolve4).not.toHaveBeenCalled();
  });

  const unsupportedSchemas: z.ZodType[] = [
    z.array(z.string()),
    z.object({ answer: z.string() }),
    z.strictObject({ nested: z.object({ answer: z.string() }) }),
    z.strictObject({ answer: z.string().regex(/fixture/) }),
    z.strictObject({ answer: z.unknown() }),
    z.strictObject({ answer: z.tuple([z.string()]) }),
    z.strictObject({ answer: z.array(z.string()).min(1.5) }),
    z.strictObject({ answer: z.array(z.string()).max(-1) }),
    z.strictObject({ answer: z.array(z.string()).min(2).max(1) }),
    z.strictObject({ answer: z.literal([1, Infinity]) }),
    z.strictObject({ answer: z.literal(NaN) }),
    z.strictObject({ answer: z.literal([1, "draft"]) }),
    z.strictObject({ answer: z.number().meta({ minimum: "0" }) }),
    z.strictObject({ answer: z.string().meta({ minItems: 1 }) }),
  ];
  it.each(unsupportedSchemas)("denies schema %j before DNS", (unsupported) => {
    const config = settings();
    const prepared = prepareGoogleChat(config, "default", turn(), unsupported);
    expect(prepared).toEqual({ kind: "denied", code: "invalid_schema" });
    expect(wire.resolve4).not.toHaveBeenCalled();
    expect(wire.resolve6).not.toHaveBeenCalled();
    expect(wire.request).not.toHaveBeenCalled();
  });

  it("accounts for the wrapper at the maximum response depth", async () => {
    let atLimit: z.ZodType = z.string();
    let value: unknown = "fictional answer";
    for (let depth = 0; depth < 63; depth++) {
      atLimit = z.strictObject({ nested: atLimit });
      value = { nested: value };
    }
    const config = settings();
    const input = turn();
    const tooDeep = z.strictObject({ nested: atLimit });
    expect(prepareGoogleChat(config, "default", input, tooDeep)).toEqual({
      kind: "denied",
      code: "invalid_schema",
    });
    expect(wire.resolve4).not.toHaveBeenCalled();
    expect(wire.resolve6).not.toHaveBeenCalled();
    expect(wire.request).not.toHaveBeenCalled();

    reply(
      JSON.stringify({
        candidates: [
          {
            ...candidate,
            content: { ...content, parts: [{ text: JSON.stringify(value) }] },
          },
        ],
        usageMetadata,
      }),
    );
    const prepared = prepareGoogleChat(config, "default", input, atLimit);
    if (prepared.kind !== "prepared") throw new Error("Expected attempt");
    expect(await prepared.invoke()).toEqual({
      kind: "complete",
      usage,
      output: { ok: true, value },
    });
  });

  it("accepts supported nested schemas", async () => {
    const nested = z.strictObject({
      usage: z.strictObject({
        items: z.array(z.number()).min(1).max(2),
        status: z.literal("draft").nullable(),
        note: z.string().optional(),
      }),
    });
    reply(
      JSON.stringify({
        candidates: [
          {
            ...candidate,
            content: {
              role: "model",
              parts: [
                { text: '{"usage":' },
                {
                  text: '{"items":[1.25],"status":"draft"}}',
                  thought: false,
                  thoughtSignature: "YQ==",
                },
              ],
            },
          },
        ],
        usageMetadata,
      }),
    );
    const prepared = prepareGoogleChat(settings(), "default", turn(), nested);
    if (prepared.kind !== "prepared") throw new Error("Expected attempt");
    const value = { usage: { items: [1.25], status: "draft" } };
    expect(await prepared.invoke()).toEqual({
      kind: "complete",
      usage,
      output: { ok: true, value },
    });
  });

  it.each([
    { candidates: [candidate, candidate] },
    { candidates: [{ ...candidate, index: 1 }] },
    { candidates: [{ ...candidate, finishReason: "MAX_TOKENS" }] },
    { candidates: [{ ...candidate, finishReason: "RECITATION" }] },
    { candidates: [{ ...candidate, finishReason: "SAFETY" }] },
    {
      promptFeedback: { blockReason: "SAFETY", blockReasonMessage: fakeKey },
      candidates: [],
    },
    {
      candidates: [
        {
          ...candidate,
          safetyRatings: [
            {
              category: "HARM_CATEGORY_HARASSMENT",
              probability: "HIGH",
              blocked: true,
            },
          ],
        },
      ],
    },
    { promptFeedback: { safetyRatings: [{ blocked: "false" }] } },
    {
      candidates: [
        {
          ...candidate,
          content: { ...content, parts: [{ text: fakeKey, thought: true }] },
        },
      ],
    },
    {
      candidates: [
        {
          ...candidate,
          content: {
            ...content,
            parts: [
              ...content.parts,
              { functionCall: { name: "fixture_tool" } },
            ],
          },
        },
      ],
    },
    { candidates: [{ ...candidate, groundingMetadata: {} }] },
    { automaticFunctionCallingHistory: [] },
  ])(
    "denies unsupported reply %j while preserving complete usage",
    async (patch) => {
      const envelope = { candidates: [candidate], usageMetadata, ...patch };
      reply(JSON.stringify(envelope));
      expect(await attempt().invoke()).toEqual({
        kind: "complete",
        usage,
        output: { ok: false, code: "invalid_reply" },
      });
      expect(wire.request).toHaveBeenCalledTimes(1);
    },
  );

  it("settles a prompt-only safety block at verified prompt usage", async () => {
    const { prepared, reservation } = reservedAttempt();
    reply(
      JSON.stringify({
        promptFeedback: { blockReason: "SAFETY" },
        usageMetadata: promptOnlyUsage,
      }),
    );
    const result = await prepared.invoke();
    expect(result).toEqual({
      kind: "complete",
      usage: {
        inputTokens: 12,
        outputTokens: 0,
        totalTokens: 12,
        cachedInputTokens: 0,
        reasoningOutputTokens: 0,
      },
      output: { ok: false, code: "invalid_reply" },
    });
    if (result.kind !== "complete") throw new Error("Missing verified usage");
    expect(settleModelUsage(reservation, result)).toEqual({
      kind: "settled",
      charge: { inputTokens: 12, outputTokens: 0, costUsdMicros: 12 },
    });
  });

  it("denies an answer without billing metadata", async () => {
    reply(JSON.stringify({ candidates: [candidate] }));
    expect(await attempt().invoke()).toEqual({
      kind: "missing-usage",
      code: "missing_usage",
    });
  });

  it.each([
    { totalTokenCount: 18 },
    { cachedContentTokenCount: 13 },
    { thoughtsTokenCount: "3" },
    { toolCount: 1 },
    { promptTokensDetails: [{ modality: "IMAGE", tokenCount: 12 }] },
  ])("rejects inconsistent or unsupported usage %j", async (patch) => {
    reply(
      JSON.stringify({
        candidates: [candidate],
        usageMetadata: { ...usageMetadata, ...patch },
      }),
    );
    expect(await attempt().invoke()).toEqual({
      kind: "invalid-usage",
      code: "invalid_usage",
    });
  });

  it.each([
    {
      candidates: [{ ...candidate, tokenCount: 4 }],
      usageMetadata: promptOnlyUsage,
    },
    { candidates: [{ ...candidate, tokenCount: 3 }], usageMetadata },
    {
      candidates: [{ ...candidate, tokenCount: 4 }, candidate],
      usageMetadata,
    },
    {
      candidates: [candidate, { ...candidate, tokenCount: 4 }],
      usageMetadata,
    },
    {
      candidates: [candidate, { ...candidate, tokenCount: 3 }, candidate],
      usageMetadata,
    },
    {
      candidates: [candidate, candidate],
      usageMetadata: {
        ...promptOnlyUsage,
        candidatesTokenCount: 1,
        totalTokenCount: 13,
      },
    },
    {
      candidates: [candidate, { ...candidate, tokenCount: 0 }],
      usageMetadata,
    },
    {
      candidates: [{ ...mixedCandidate, tokenCount: 4 }],
      usageMetadata: {
        ...promptOnlyUsage,
        candidatesTokenCount: 4,
        totalTokenCount: 16,
      },
    },
    {
      candidates: [mixedCandidate],
      usageMetadata: {
        ...promptOnlyUsage,
        candidatesTokenCount: 4,
        thoughtsTokenCount: 0,
        totalTokenCount: 16,
      },
    },
    {
      candidates: [mixedCandidate, mixedCandidate],
      usageMetadata: {
        ...usageMetadata,
        thoughtsTokenCount: 1,
        totalTokenCount: 17,
      },
    },
    {
      candidates: [{ ...candidate, finishReason: "SAFETY", tokenCount: 5 }],
      usageMetadata,
    },
    {
      candidates: [
        { ...candidate, tokenCount: 3 },
        { ...candidate, tokenCount: 2 },
      ],
      usageMetadata,
    },
    { candidates: [{ ...candidate, tokenCount: "4" }], usageMetadata },
    { candidates: [{ ...candidate, tokenCount: null }], usageMetadata },
    { candidates: [candidate], usageMetadata: promptOnlyUsage },
    {
      candidates: [{ ...candidate, tokenCount: 0 }],
      usageMetadata: { ...promptOnlyUsage, candidatesTokenCount: 0 },
    },
    {
      candidates: [candidate],
      usageMetadata: {
        ...promptOnlyUsage,
        thoughtsTokenCount: 3,
        totalTokenCount: 15,
      },
    },
    {
      candidates: [
        {
          ...candidate,
          finishReason: "SAFETY",
          content: { ...content, parts: [{ text: " " }] },
        },
      ],
      usageMetadata: promptOnlyUsage,
    },
    {
      candidates: [
        {
          ...candidate,
          content: {
            ...content,
            parts: [{ functionCall: { name: "fixture_tool" } }],
          },
        },
      ],
      usageMetadata: promptOnlyUsage,
    },
  ])("halts settlement for contradictory candidate counts", async (body) => {
    const { prepared, reservation } = reservedAttempt();

    reply(JSON.stringify(body));
    const result = await prepared.invoke();
    // Exercise T09 with the adapter's invalid billing classification.
    const outcome =
      result.kind === "invalid-usage"
        ? { kind: "complete" as const, usage: result }
        : result;
    expect(settleModelUsage(reservation, outcome)).toEqual({
      kind: "halt",
      charge: reservation.maximum,
      reason: "invalid-usage",
    });
    expect(result).toEqual({ kind: "invalid-usage", code: "invalid_usage" });
  });

  it.each([
    {
      scenario: "the reported count comes first",
      candidates: [{ ...candidate, tokenCount: 3 }, candidate],
    },
    {
      scenario: "the reported count comes last",
      candidates: [candidate, { ...candidate, tokenCount: 3 }],
    },
    {
      scenario: "two uncounted candidates need the remainder",
      candidates: [candidate, { ...candidate, tokenCount: 2 }, candidate],
    },
    {
      scenario: "the uncounted candidate has no output",
      candidates: [{ ...candidate, tokenCount: 4 }, { finishReason: "SAFETY" }],
    },
    {
      scenario: "visible and thought output both have usage",
      candidates: [{ ...mixedCandidate, tokenCount: 4 }],
    },
  ])("settles denied output when $scenario", async ({ candidates }) => {
    const { prepared, reservation } = reservedAttempt();
    reply(JSON.stringify({ candidates, usageMetadata }));

    const result = await prepared.invoke();
    expect(result).toEqual({
      kind: "complete",
      usage,
      output: { ok: false, code: "invalid_reply" },
    });
    if (result.kind !== "complete") throw new Error("Missing verified usage");
    expect(settleModelUsage(reservation, result)).toEqual({
      kind: "settled",
      charge: { inputTokens: 12, outputTokens: 7, costUsdMicros: 19 },
    });
  });

  it("retains the reservation for a candidate count that rounds on the wire", async () => {
    const { prepared, reservation } = reservedAttempt();
    const body = JSON.stringify({
      candidates: [{ ...candidate, tokenCount: 4 }],
      usageMetadata,
    });
    reply(body.replace('"tokenCount":4', '"tokenCount":4.00000000000000001'));

    const result = await prepared.invoke();
    expect(result).toEqual({ kind: "ambiguous", code: "invalid_json" });
    if (result.kind !== "ambiguous") throw new Error("Expected invalid JSON");
    expect(settleModelUsage(reservation, result)).toEqual({
      kind: "retained",
      charge: reservation.maximum,
      reason: "ambiguous",
    });
  });

  it("keeps verified thought usage for a denied thought-only reply", async () => {
    reply(
      JSON.stringify({
        candidates: [
          {
            ...candidate,
            content: {
              ...content,
              parts: [thoughtPart],
            },
          },
        ],
        usageMetadata: {
          ...promptOnlyUsage,
          thoughtsTokenCount: 3,
          totalTokenCount: 15,
        },
      }),
    );
    expect(await attempt().invoke()).toEqual({
      kind: "complete",
      usage: {
        ...usage,
        outputTokens: 3,
        totalTokens: 15,
        cachedInputTokens: 0,
      },
      output: { ok: false, code: "invalid_reply" },
    });
  });

  it("keeps billing for a denied tool prompt", async () => {
    reply(
      JSON.stringify({
        candidates: [candidate],
        usageMetadata: {
          ...usageMetadata,
          toolUsePromptTokenCount: 2,
          totalTokenCount: 21,
        },
      }),
    );
    expect(await attempt().invoke()).toEqual({
      kind: "complete",
      usage: { ...usage, inputTokens: 14, totalTokens: 21 },
      output: { ok: false, code: "invalid_reply" },
    });
  });

  it.each([
    '"promptTokenCount":12.0000000000000001',
    '"promptTokenCount":12,"promptTokenCount":12',
    '"promptTokenCount":12e0',
  ])("rejects token spelling %s before number conversion", async (field) => {
    const body = JSON.stringify({ candidates: [candidate], usageMetadata });
    reply(body.replace('"promptTokenCount":12', field));
    expect(await attempt().invoke()).toEqual({
      kind: "ambiguous",
      code: "invalid_json",
    });
  });

  it.each(['{"answer":1}', '{"answer":"x","answer":"y"}', fakeKey])(
    "rejects invalid answer text while preserving exact billing",
    async (text) => {
      reply(
        JSON.stringify({
          candidates: [
            { ...candidate, content: { ...content, parts: [{ text }] } },
          ],
          usageMetadata,
        }),
      );
      expect(await attempt().invoke()).toEqual({
        kind: "complete",
        usage,
        output: { ok: false, code: "invalid_output" },
      });
    },
  );

  it("halts settlement for a denied output overrun", async () => {
    const { prepared, reservation } = reservedAttempt(
      settings({ LLM_MAX_BILLABLE_OUTPUT_TOKENS: "6" }),
    );
    reply(JSON.stringify({ candidates: [], usageMetadata }));
    const result = await prepared.invoke();
    expect(result).toEqual({
      kind: "complete",
      usage,
      output: { ok: false, code: "usage_overrun" },
    });
    if (result.kind !== "complete") throw new Error("Missing verified usage");
    expect(settleModelUsage(reservation, result)).toEqual({
      kind: "halt",
      charge: reservation.maximum,
      reason: "usage-overrun",
    });
  });

  it("redacts provider errors and rejects private DNS answers", async () => {
    reply(fakeKey, 403);
    expect(await attempt().invoke()).toEqual({
      kind: "ambiguous",
      code: "provider_status",
    });
    wire.resolve6.mockResolvedValueOnce(["::1"]);
    expect(await attempt().invoke()).toEqual({
      kind: "ambiguous",
      code: "address_denied",
    });
    expect(wire.request).toHaveBeenCalledTimes(1);
  });

  it("cancels one request and redacts the reason", async () => {
    const controller = new AbortController();
    const prepared = attempt();
    const stream = new PassThrough();
    reply(stream);
    const pending = prepared.invoke(controller.signal);
    await vi.waitFor(() => expect(wire.request).toHaveBeenCalledTimes(1));
    controller.abort(new Error(fakeKey));
    expect(await pending).toEqual({ kind: "ambiguous", code: "aborted" });
    expect(stream.destroyed).toBe(true);
    expect(await prepared.invoke()).toEqual({
      kind: "ambiguous",
      code: "runtime_denied",
    });
    expect(await attempt().invoke(controller.signal)).toEqual({
      kind: "ambiguous",
      code: "aborted",
    });
    expect(wire.request).toHaveBeenCalledTimes(1);
  });

  it("denies unsafe LangChain settings before DNS", async () => {
    vi.stubEnv("LANGSMITH_TRACING", "true");
    expect(await attempt().invoke()).toEqual({
      kind: "ambiguous",
      code: "runtime_denied",
    });
    expect(wire.resolve4).not.toHaveBeenCalled();
  });
});
