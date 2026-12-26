import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import type { RequestOptions } from "node:https";
import { PassThrough, Readable } from "node:stream";
import type { DetailedPeerCertificate } from "node:tls";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readModelSettings } from "../settings/index.ts";
import { reserveModelUsage, settleModelUsage } from "../usage/index.ts";
import { isPublicAddress, providerDestination } from "./destination.ts";
import { requestModelJson } from "./index.ts";

type RequestStub = (
  options: RequestOptions,
  receive: (response: IncomingMessage) => void,
) => EventEmitter & { end: (body: string) => void };

const wire = vi.hoisted(() => ({
  resolve4: vi.fn<(name: string) => Promise<string[]>>(),
  resolve6: vi.fn<(name: string) => Promise<string[]>>(),
  cancel: vi.fn(),
  request: vi.fn<RequestStub>(),
}));

vi.mock(
  "@opencharter/core/server/agent-network-diagnostics",
  () => import("../../../../core/src/agent-startup.fixture.ts"),
);
vi.mock("node:dns/promises", () => ({
  Resolver: class {
    resolve4 = wire.resolve4;
    resolve6 = wire.resolve6;
    cancel = wire.cancel;
  },
}));

vi.mock("node:https", async (original) => ({
  ...(await original<typeof import("node:https")>()),
  request: wire.request,
}));

const fakeCredential = "fixture-model-key";
const fixtureIpv4 = "11.22.33.44";
const fixtureIpv6 = "2600::12";

function settings(overrides: Record<string, string> = {}) {
  const config = readModelSettings({
    LLM_ENABLED: "1",
    LLM_PROVIDER: "openai-compatible",
    LLM_BASE_URL: "https://models.example.invalid:8443/custom/v1/",
    LLM_MODEL: "fixture-model",
    LLM_API_KEY: fakeCredential,
    LLM_INPUT_USD_PER_MILLION_TOKENS: "1",
    LLM_OUTPUT_USD_PER_MILLION_TOKENS: "1",
    LLM_MAX_INPUT_TOKENS: "100",
    LLM_MAX_OUTPUT_TOKENS: "100",
    LLM_RUN_BUDGET_USD: "1",
    LLM_MONTHLY_BUDGET_USD: "10",
    ...overrides,
  });
  if (!config.enabled) throw new Error("Expected enabled settings");
  return config;
}

function reply(
  chunks: Iterable<Buffer> | AsyncIterable<Buffer> | Readable,
  statusCode = 200,
  headers: IncomingMessage["headers"] = {},
) {
  const stream = chunks instanceof Readable ? chunks : Readable.from(chunks);
  const response = Object.assign(stream, {
    statusCode,
    headers,
    complete: true,
  });
  wire.request.mockImplementation((options, receive) => {
    const outgoing = new EventEmitter();
    options.signal?.addEventListener(
      "abort",
      () => {
        response.destroy(new Error("fixture cancellation detail"));
        outgoing.emit("error", new Error("fixture cancellation detail"));
      },
      { once: true },
    );
    return Object.assign(outgoing, {
      end() {
        receive(response as unknown as IncomingMessage);
      },
    });
  });
  return response;
}

beforeEach(() => {
  vi.resetAllMocks();
  wire.resolve4.mockResolvedValue([fixtureIpv4]);
  wire.resolve6.mockResolvedValue([fixtureIpv6]);
  reply([Buffer.from('{"reply":"fictional"}')]);
});

afterEach(() => vi.unstubAllEnvs());

describe("model destinations", () => {
  it.each([
    "http://models.example.invalid/v1",
    "https://user:password@models.example.invalid/v1",
    "https://models.example.invalid/v1?key=fixture",
    "https://models.example.invalid/v1#fragment",
    "https://models.example.invalid/v1/%2f",
    "https://models.example.invalid/v1/../v2",
    "https://models.example.invalid//another-host/v1",
    "https://models.example.invalid\\@different.example.invalid/v1",
  ])("denies configured URL %s", (baseUrl) => {
    const route = settings().routes.default;
    expect(
      providerDestination({ ...route, provider: "openai-compatible", baseUrl }),
    ).toBeUndefined();
    expect(wire.resolve4).not.toHaveBeenCalled();
    expect(wire.request).not.toHaveBeenCalled();
  });

  it.each([
    "0.1.2.3",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.0.1",
    "172.31.255.255",
    "192.0.2.1",
    "192.168.1.1",
    "198.19.0.1",
    "224.1.2.3",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:11.22.33.44",
    "64:ff9b::a00:1",
    "2001:db8::1",
    "2002:7f00:1::1",
    "3fff::1",
    "fd00::1",
    "fe80::1%eth0",
    "ff01::1",
    "fixture.invalid",
  ])("denies non-public address %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe("model transport", () => {
  it("loads the transport with Node's native TypeScript loader", () => {
    execFileSync(process.execPath, [
      "--input-type=module",
      "--eval",
      'const mod = await import(process.argv[1]); if (typeof mod.requestModelJson !== "function") process.exit(1);',
      new URL("./index.ts", import.meta.url).href,
    ]);
  });

  it.each([
    ["NODE_DEBUG", "fixture"],
    ["NODE_DEBUG_NATIVE", "fixture"],
    ["SSLKEYLOGFILE", "fixture.keys"],
    ["NODE_OPTIONS", "--tls_keylog=fixture.keys"],
  ])("blocks %s before provider DNS or HTTPS", async (name, value) => {
    const config = settings();
    vi.stubEnv(name, value);

    await expect(requestModelJson(config, "default", "{}")).resolves.toEqual({
      ok: false,
      code: "transport_failed",
    });
    expect(wire.resolve4.mock.calls.length).toBe(0);
    expect(wire.resolve6.mock.calls.length).toBe(0);
    expect(wire.request.mock.calls.length).toBe(0);
  });

  it("rechecks diagnostics after provider DNS resolution", async () => {
    wire.resolve4.mockImplementationOnce(async () => {
      await Promise.resolve();
      vi.stubEnv("NODE_DEBUG_NATIVE", "fixture");
      return [fixtureIpv4];
    });

    const result = await requestModelJson(settings(), "default", "{}");
    expect(result).toEqual({ ok: false, code: "transport_failed" });
    expect(wire.resolve4.mock.calls.length).toBe(1);
    expect(wire.request.mock.calls.length).toBe(0);
  });

  it("pins the address and preserves HTTP and TLS identity", async () => {
    wire.resolve4
      .mockResolvedValueOnce([fixtureIpv4])
      .mockResolvedValue(["127.0.0.1"]);
    const config = settings();

    const result = await requestModelJson(config, "default", '{"text":"é"}');
    expect(result).toEqual({
      ok: true,
      value: { reply: "fictional" },
    });
    expect(wire.resolve4.mock.calls).toEqual([["models.example.invalid."]]);
    expect(wire.resolve6.mock.calls).toEqual([["models.example.invalid."]]);
    expect(wire.request).toHaveBeenCalledTimes(1);
    const [options] = wire.request.mock.calls[0];
    expect(options).toMatchObject({
      hostname: fixtureIpv4,
      port: "8443",
      path: "/custom/v1/chat/completions",
      method: "POST",
      servername: "models.example.invalid",
      rejectUnauthorized: true,
      headers: {
        host: "models.example.invalid:8443",
        authorization: "Bearer " + fakeCredential,
        "content-length": "13",
        "accept-encoding": "identity",
      },
    });
    expect(
      options.checkServerIdentity?.(fixtureIpv4, {
        subjectaltname: "DNS:models.example.invalid",
      } as DetailedPeerCertificate),
    ).toBeUndefined();
    expect(
      options.checkServerIdentity?.(fixtureIpv4, {
        subjectaltname: "IP Address:" + fixtureIpv4,
      } as DetailedPeerCertificate),
    ).toMatchObject({ code: "ERR_TLS_CERT_ALTNAME_INVALID" });

    expect(await requestModelJson(config, "default", "{}")).toEqual({
      ok: false,
      code: "address_denied",
    });
    expect(wire.request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["openai", "api.openai.com", "/v1/chat/completions", "authorization"],
    ["anthropic", "api.anthropic.com", "/v1/messages", "x-api-key"],
    [
      "google",
      "generativelanguage.googleapis.com",
      "/v1beta/models/fixture-model:generateContent",
      "x-goog-api-key",
    ],
  ])(
    "uses only the selected %s credential and endpoint",
    async (provider, host, path, header) => {
      const alternate = "fixture-override-key";
      const config = settings({
        LLM_PROVIDER_DRAFTING: provider,
        LLM_MODEL_DRAFTING: "fixture-model",
        LLM_API_KEY_DRAFTING: alternate,
        LLM_INPUT_USD_PER_MILLION_TOKENS_DRAFTING: "1",
        LLM_OUTPUT_USD_PER_MILLION_TOKENS_DRAFTING: "1",
      });
      const result = await requestModelJson(config, "drafting", "{}");
      expect(result.ok).toBe(true);
      const [options] = wire.request.mock.calls[0];
      expect(options).toMatchObject({
        path,
        headers: {
          host,
          [header]: provider === "openai" ? "Bearer " + alternate : alternate,
        },
      });
      expect(JSON.stringify(options.headers)).not.toContain(fakeCredential);
    },
  );

  it("checks every DNS answer and requires both lookups", async () => {
    wire.resolve6.mockResolvedValueOnce([fixtureIpv6, "::ffff:11.22.33.44"]);
    expect(await requestModelJson(settings(), "default", "{}")).toEqual({
      ok: false,
      code: "address_denied",
    });
    wire.resolve6.mockRejectedValueOnce(new Error("fixture resolver detail"));
    expect(await requestModelJson(settings(), "default", "{}")).toEqual({
      ok: false,
      code: "dns_failed",
    });
    expect(wire.request).not.toHaveBeenCalled();
  });

  it("accepts an absent DNS family and denies a private literal", async () => {
    wire.resolve4.mockRejectedValueOnce(
      Object.assign(new Error(), { code: "ENODATA" }),
    );
    const result = await requestModelJson(settings(), "default", "{}");
    expect(result.ok).toBe(true);
    expect(wire.request.mock.calls[0][0].hostname).toBe(fixtureIpv6);

    const config = settings({ LLM_BASE_URL: "https://2130706433/v1" });
    expect(await requestModelJson(config, "default", "{}")).toEqual({
      ok: false,
      code: "address_denied",
    });
    expect(wire.resolve4).toHaveBeenCalledTimes(1);
    expect(wire.request).toHaveBeenCalledTimes(1);
  });

  it("rejects forged settings and oversized bodies before DNS", async () => {
    const config = settings();
    expect(await requestModelJson({ ...config }, "default", "{}")).toEqual({
      ok: false,
      code: "invalid_destination",
    });
    const result = await requestModelJson(
      config,
      "default",
      "é".repeat(600_000),
    );
    expect(result).toEqual({ ok: false, code: "request_too_large" });
    expect(wire.resolve4).not.toHaveBeenCalled();
    expect(wire.request).not.toHaveBeenCalled();
  });

  it.each([
    [302, { location: "https://different.example.invalid" }, "redirect_denied"],
    [401, {}, "provider_status"],
    [200, { "content-encoding": "gzip" }, "encoding_denied"],
    [200, { "content-length": "4194305" }, "response_too_large"],
  ] as const)(
    "refuses response status %i with headers %j before reading",
    async (status, headers, code) => {
      const response = reply([Buffer.from(fakeCredential)], status, headers);
      expect(await requestModelJson(settings(), "default", "{}")).toEqual({
        ok: false,
        code,
      });
      expect(response.destroyed).toBe(true);
      expect(response.readableDidRead).toBe(false);
      expect(wire.request).toHaveBeenCalledTimes(1);
    },
  );

  it("caps streamed bytes and closes responses with invalid JSON", async () => {
    reply([Buffer.alloc(4 * 1024 * 1024), Buffer.alloc(1)]);
    expect(await requestModelJson(settings(), "default", "{}")).toEqual({
      ok: false,
      code: "response_too_large",
    });
    reply([Buffer.from("malformed fixture response with " + fakeCredential)]);
    expect(await requestModelJson(settings(), "default", "{}")).toEqual({
      ok: false,
      code: "invalid_json",
    });
  });

  it("rejects informational responses and destroys the request", async () => {
    const outgoing = Object.assign(new EventEmitter(), {
      destroy: vi.fn(),
      end() {
        outgoing.emit("information", { statusCode: 103 });
      },
    });
    wire.request.mockReturnValue(outgoing);
    expect(await requestModelJson(settings(), "default", "{}")).toEqual({
      ok: false,
      code: "provider_status",
    });
    expect(outgoing.destroy).toHaveBeenCalledTimes(1);
    expect(wire.request).toHaveBeenCalledTimes(1);
  });

  it("handles a connection closed before response headers", async () => {
    wire.request.mockImplementation(() => {
      const outgoing = new EventEmitter();
      return Object.assign(outgoing, {
        end() {
          outgoing.emit("close");
        },
      });
    });
    expect(await requestModelJson(settings(), "default", "{}")).toEqual({
      ok: false,
      code: "transport_failed",
    });
    expect(wire.request).toHaveBeenCalledTimes(1);
  });

  it("redacts stream errors", async () => {
    async function* failingStream() {
      yield Buffer.from("{");
      throw new Error("fixture response and " + fakeCredential);
    }
    reply(failingStream());
    expect(await requestModelJson(settings(), "default", "{}")).toEqual({
      ok: false,
      code: "transport_failed",
    });
  });

  it("cancels a DNS resolution that runs past the deadline", async () => {
    vi.useFakeTimers();
    try {
      wire.resolve4.mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            wire.cancel.mockImplementation(() => {
              reject(new Error("cancelled"));
            });
          }),
      );
      const result = requestModelJson(settings(), "default", "{}");
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await result).toEqual({ ok: false, code: "timeout" });
      expect(wire.cancel).toHaveBeenCalled();
      expect(wire.request).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("times out while receiving a response", async () => {
    vi.useFakeTimers();
    try {
      const stream = reply(new PassThrough());
      const result = requestModelJson(settings(), "default", "{}");
      await vi.advanceTimersByTimeAsync(29_999);
      expect(wire.request).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(await result).toEqual({ ok: false, code: "timeout" });
      expect(stream.destroyed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels an active response and redacts abort reasons", async () => {
    const controller = new AbortController();
    const stream = reply(new PassThrough());
    const result = requestModelJson(
      settings(),
      "default",
      "{}",
      controller.signal,
    );
    await vi.waitFor(() => expect(wire.request).toHaveBeenCalledTimes(1));
    controller.abort(new Error(fakeCredential));
    expect(await result).toEqual({ ok: false, code: "aborted" });
    expect(stream.destroyed).toBe(true);

    const preAborted = await requestModelJson(
      settings(),
      "default",
      "{}",
      controller.signal,
    );
    expect(preAborted).toEqual({ ok: false, code: "aborted" });
    expect(wire.request).toHaveBeenCalledTimes(1);
  });
});

describe("provider JSON decoding", () => {
  it.each([
    {
      provider: "openai",
      envelope: {
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: 'Fictional é {"usage":{"tokens":1e0,"tokens":0}}',
            },
            logprobs: { content: [{ token: "é", logprob: -0.125 }] },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: 12,
          completion_tokens: 4,
          total_tokens: 16,
          prompt_tokens_details: { cached_tokens: 0 },
          completion_tokens_details: { reasoning_tokens: 1 },
        },
      },
    },
    {
      provider: "anthropic",
      envelope: {
        type: "message",
        role: "assistant",
        content: [{ type: "text", text: 'Fictional "reply"' }],
        stop_reason: "end_turn",
        usage: {
          input_tokens: 12,
          output_tokens: 4,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
      },
    },
    {
      provider: "google",
      envelope: {
        candidates: [
          {
            content: { role: "model", parts: [{ text: "Fictional reply" }] },
            finishReason: "STOP",
            avgLogprobs: -0.25,
            tokenCount: 4,
          },
        ],
        usageMetadata: {
          promptTokenCount: 12,
          candidatesTokenCount: 4,
          totalTokenCount: 16,
          promptTokensDetails: [{ modality: "TEXT", tokenCount: 12 }],
        },
      },
    },
  ])("preserves a valid $provider envelope", async ({ provider, envelope }) => {
    const config = settings({ LLM_PROVIDER: provider, LLM_BASE_URL: "" });
    const bytes = Buffer.from(JSON.stringify(envelope));
    const multibyteStart = bytes.indexOf(0xc3);
    const split =
      multibyteStart >= 0 ? multibyteStart + 1 : Math.floor(bytes.length / 2);
    reply([bytes.subarray(0, split), bytes.subarray(split)]);
    expect(await requestModelJson(config, "default", "{}")).toEqual({
      ok: true,
      value: envelope,
    });
  });

  it.each([
    '{"usage":{"prompt_tokens":13,"prompt_tokens":1}}',
    '{"usage":{"prompt_tokens":13,"prompt_\\u0074okens":1}}',
    '{"usage":{"prompt_tokens":13},"us\\u0061ge":{"prompt_tokens":1}}',
    '{"us\\u0061ge":{"prompt_tokens":1.0}}',
    '{"usage":{"completion_tokens_details":{"reasoning_tokens":0e0}}}',
    '{"usage":{"prompt_tokens":1e309}}',
    '{"usageMetadata":{"promptTokensDetails":[{"tokenCount":1.0}]}}',
    '{"usageMetadata":{"promptTokensDetails":[{"tokenCount":2,"token\\u0043ount":1}]}}',
    '{"candidates":[{"tokenCount":4,"token\\u0043ount":4}]}',
    '{"choices":[{"message":{"content":"first","content":"second"}}]}',
    '{"metadata":{"usage":{"rate":0.25,"r\\u0061te":0.5}},"usage":{"output_tokens":4}}',
    '{"usage":{"prompt_tokens":01}}',
    '{"usage":{"prompt_tokens":1,}}',
    '{"metadata":{"string":"\\q"}}',
  ])("returns fixed invalid_json for %s", async (body) => {
    reply([Buffer.from(body)]);
    expect(await requestModelJson(settings(), "default", "{}")).toEqual({
      ok: false,
      code: "invalid_json",
    });
  });

  it.each([
    '{"candidates":[{"tokenCount":4.00000000000000001}]}',
    '{"candidates":[{"tokenCount":-0}]}',
    '{"candidates":[{"tokenCount":9007199254740993}]}',
    '{"candidates":[{"tokenCount":4},{"tokenCount":1e-400}]}',
    '{"candid\\u0061tes":[{"token\\u0043ount":4e0}]}',
  ])("rejects malformed Google candidate counts in %s", async (body) => {
    const config = settings({ LLM_PROVIDER: "google", LLM_BASE_URL: "" });
    reply([Buffer.from(body)]);
    expect(await requestModelJson(config, "default", "{}")).toEqual({
      ok: false,
      code: "invalid_json",
    });
  });

  it("preserves unrelated candidate metadata for compatible chat", async () => {
    const config = settings({
      LLM_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/",
    });
    const envelope = {
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "Fictional reply" },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
      candidates: [{ tokenCount: 4.25 }],
    };
    reply([Buffer.from(JSON.stringify(envelope))]);
    expect(await requestModelJson(config, "default", "{}")).toEqual({
      ok: true,
      value: envelope,
    });
  });

  it("preserves decimal metadata under nested usage names", async () => {
    reply([
      Buffer.from(
        '{"metadata":{"usage":{"rate":1.25},"usageMetadata":{"delta":2.5e-2}},"usage":{"output_tokens":9007199254740991}}',
      ),
    ]);
    expect(await requestModelJson(settings(), "default", "{}")).toEqual({
      ok: true,
      value: {
        metadata: { usage: { rate: 1.25 }, usageMetadata: { delta: 0.025 } },
        usage: { output_tokens: Number.MAX_SAFE_INTEGER },
      },
    });
  });

  it("preserves decimals outside direct top-level candidate counts", async () => {
    const envelope = {
      candidates: [
        { tokenCount: 4, avgLogprobs: -0.25, metadata: { tokenCount: 0.5 } },
      ],
      metadata: { candidates: [{ tokenCount: 1.25 }] },
    };
    reply([Buffer.from(JSON.stringify(envelope))]);
    expect(
      await requestModelJson(
        settings({ LLM_PROVIDER: "google", LLM_BASE_URL: "" }),
        "default",
        "{}",
      ),
    ).toEqual({ ok: true, value: envelope });
  });

  it.each([
    ["[", "]"],
    ['{"nested":', "}"],
  ])(
    "allows 64 levels starting with %s and rejects deeper JSON",
    async (open, close) => {
      const config = settings();
      reply([Buffer.from(open.repeat(64) + "null" + close.repeat(64))]);
      expect((await requestModelJson(config, "default", "{}")).ok).toBe(true);

      reply([Buffer.from(open.repeat(65) + "null" + close.repeat(65))]);
      expect(await requestModelJson(config, "default", "{}")).toEqual({
        ok: false,
        code: "invalid_json",
      });
    },
  );

  it("rejects invalid UTF-8 with the same fixed diagnostic", async () => {
    reply([Buffer.from([0x22, 0xc3, 0x22])]);
    expect(await requestModelJson(settings(), "default", "{}")).toEqual({
      ok: false,
      code: "invalid_json",
    });
  });

  it.each([
    ["ordinary integers", "1", "3", "settled"],
    ["a rounding fraction", "1.00000000000000001", "3", "retained"],
    ["positive underflow", "1e-400", "2", "retained"],
    ["negative underflow", "-1e-400", "2", "retained"],
    ["exponent notation", "1E+0", "3", "retained"],
    ["negative zero", "-0", "2", "retained"],
    ["an unsafe integer", "9007199254740993", "9007199254740995", "retained"],
    ["a duplicate count", '20,"prompt_\\u0074okens":1', "3", "retained"],
    ["a quoted count", '"1"', "3", "halt"],
  ])(
    "settles only unambiguous numeric usage when given %s",
    async (_label, input, total, expected) => {
      const config = settings();
      const reserved = reserveModelUsage(
        config,
        "default",
        {
          route: config.routes.default,
          bounds: {
            input: { source: "configured-worst-case", tokens: 50 },
            output: { source: "provider-enforced", tokens: 50 },
          },
        },
        {
          runInputTokens: 100,
          runOutputTokens: 100,
          runUsdMicros: 1_000,
          monthlyUsdMicros: 1_000,
        },
      );
      if (reserved.kind !== "reserved") throw new Error("Expected reservation");

      reply([
        Buffer.from(
          '{"usage":{"prompt_tokens":' +
            input +
            ',"completion_tokens":2,"total_tokens":' +
            total +
            "}}",
        ),
      ]);
      const result = await requestModelJson(config, "default", "{}");
      const usage = result.ok
        ? (
            result.value as {
              usage: {
                prompt_tokens: unknown;
                completion_tokens: unknown;
                total_tokens: unknown;
              };
            }
          ).usage
        : undefined;
      const settlement = settleModelUsage(
        reserved.reservation,
        usage
          ? {
              kind: "complete",
              usage: {
                inputTokens: usage.prompt_tokens,
                outputTokens: usage.completion_tokens,
                totalTokens: usage.total_tokens,
                cachedInputTokens: 0,
                reasoningOutputTokens: 0,
              },
            }
          : { kind: "ambiguous" },
      );

      expect(settlement.kind).toBe(expected);
      expect(settlement.charge).toEqual(
        expected === "settled"
          ? { inputTokens: 1, outputTokens: 2, costUsdMicros: 3 }
          : reserved.reservation.maximum,
      );
      if (expected === "retained") {
        expect(result).toEqual({ ok: false, code: "invalid_json" });
      }
    },
  );
});
