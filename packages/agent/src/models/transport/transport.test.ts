import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import type { RequestOptions } from "node:https";
import { PassThrough, Readable } from "node:stream";
import type { DetailedPeerCertificate } from "node:tls";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readModelSettings } from "../settings/index.ts";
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
