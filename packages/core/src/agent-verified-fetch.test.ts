import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createAgentSupabaseFetch } from "./agent-verified-fetch.ts";

vi.mock("./agent-network-diagnostics.ts", () => {
  return import("./agent-startup.fixture.ts");
});

const localOrigin = "http://127.0.0.1:54321";
const endpoint = localOrigin + "/auth/v1/user";
const error = { message: "Agent Supabase request unavailable" };
const aborted = {
  name: "AbortError",
  message: "Agent Supabase request aborted",
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  "http://localhost",
  "http://example.test",
  "https://user@example.test",
  "https://example.test/rest/v1",
  "file:///tmp",
])("refuses unsupported configured origin %s", (origin) => {
  expect(() => createAgentSupabaseFetch(origin)).toThrow(error.message);
});

it("rejects non-string configured origins without coercion", () => {
  const override = vi.fn(() => {
    throw new Error("fixture detail");
  });
  const origin = new URL(localOrigin);
  Object.defineProperty(origin, Symbol.toPrimitive, { get: override });
  const create = () => createAgentSupabaseFetch(origin as unknown as string);

  expect(create).toThrow(new TypeError(error.message));
  expect(override).not.toHaveBeenCalled();
});

it("rejects URL lookalikes before dispatch without coercion", async () => {
  const localFetch = vi.fn();
  vi.stubGlobal("fetch", localFetch);
  const request = createAgentSupabaseFetch(localOrigin);
  const override = vi.fn(() => {
    throw new Error("fixture detail");
  });
  const input = Object.create(URL.prototype, {
    [Symbol.toPrimitive]: { get: override },
  }) as URL;

  const result = request(input, {
    headers: { Authorization: "Bearer fixture" },
  });

  await expect(result).rejects.toBeInstanceOf(TypeError);
  await expect(result).rejects.toMatchObject(error);
  await expect(result).rejects.not.toHaveProperty("cause");
  expect(override).not.toHaveBeenCalled();
  expect(localFetch).not.toHaveBeenCalled();
});

it("uses native URL and Headers state without invoking instance overrides", async () => {
  const localFetch = vi.fn<typeof fetch>();
  localFetch.mockResolvedValue(new Response(null));
  vi.stubGlobal("fetch", localFetch);
  const request = createAgentSupabaseFetch(localOrigin);
  const override = vi.fn(() => {
    throw new Error("fixture detail");
  });
  const input = new URL(endpoint);
  input.searchParams.set("fixture", "value");
  Object.defineProperties(input, {
    href: { get: override },
    [Symbol.toPrimitive]: { get: override },
  });
  const headers = new Headers({ Authorization: "Bearer fixture" });
  Object.defineProperties(headers, {
    forEach: { get: override },
    [Symbol.iterator]: { get: override },
  });

  await request(input, { headers });

  expect(override).not.toHaveBeenCalled();
  expect(localFetch).toHaveBeenCalledOnce();
  const [sentUrl, init] = localFetch.mock.calls[0] ?? [];
  expect(sentUrl).toEqual(new URL(endpoint + "?fixture=value"));
  const sentHeaders = new Headers(init?.headers);
  expect(sentHeaders.get("authorization")).toBe("Bearer fixture");
});

it("rejects malformed header containers before dispatch", async () => {
  const localFetch = vi.fn();
  vi.stubGlobal("fetch", localFetch);
  const request = createAgentSupabaseFetch(localOrigin);
  const override = vi.fn(() => {
    throw new Error("fixture detail");
  });
  const pair: [string, string] = ["Authorization", "Bearer fixture"];
  const pairs = [pair];
  const objectValue = new Proxy({}, { getPrototypeOf: override });
  const constructorValue = new Proxy(() => {}, { get: override });
  const containers: HeadersInit[] = [
    Object.create(Headers.prototype) as Headers,
    Object.create(Headers.prototype, {
      [Symbol.iterator]: { get: override },
    }) as Headers,
    new Proxy(new Headers(), { get: override }),
    Object.defineProperty({}, "Authorization", {
      get: override,
      enumerable: true,
    }),
    Object.defineProperty(pairs, Symbol.iterator, { get: override }),
    [Object.defineProperty(pair, "0", { get: override })],
    Object.defineProperty({}, "__proto__", {
      value: "fixture",
      enumerable: true,
    }),
    { constructor: constructorValue } as unknown as HeadersInit,
    [["Authorization", objectValue]] as unknown as HeadersInit,
  ];

  for (const headers of containers) {
    const result = request(endpoint, { headers });
    await expect(result).rejects.toBeInstanceOf(TypeError);
    await expect(result).rejects.toMatchObject(error);
    await expect(result).rejects.not.toHaveProperty("cause");
  }
  expect(override).not.toHaveBeenCalled();
  expect(localFetch).not.toHaveBeenCalled();
});

it("rejects unsupported requests before dispatch", async () => {
  const localFetch = vi.fn();
  vi.stubGlobal("fetch", localFetch);
  const request = createAgentSupabaseFetch(localOrigin);
  for (const input of [
    new Request(endpoint),
    "/auth/v1/user",
    "https://example.test/auth/v1/user",
    localOrigin + "/storage/v1/objects",
    localOrigin + "/rest/v1/%2e%2e%2fauth",
    endpoint + "#fragment",
  ]) {
    await expect(request(input)).rejects.toMatchObject(error);
  }
  const unsupported: RequestInit[] = [
    { method: "PUT" },
    { redirect: "follow" },
    { cache: "force-cache" },
    { credentials: "include" },
    { headers: { Host: "example.test" } },
    { headers: { "Transfer-Encoding": "chunked" } },
    { body: "{}" },
    { method: "POST", body: new URLSearchParams() },
    {
      method: "POST",
      body: "invalid",
      headers: { "Content-Type": "application/json" },
    },
  ];
  for (const init of unsupported) {
    await expect(request(endpoint, init)).rejects.toMatchObject(error);
  }
  vi.stubEnv("NODE_DEBUG", "http");
  await expect(request(endpoint)).rejects.toMatchObject(error);
  expect(localFetch).not.toHaveBeenCalled();
});

it.each(["PO\u017FT", "POST ", "POST\n", ""])(
  "rejects the invalid HTTP method %j before dispatch",
  async (method) => {
    const localFetch = vi.fn().mockResolvedValue(new Response(null));
    vi.stubGlobal("fetch", localFetch);
    const request = createAgentSupabaseFetch(localOrigin);
    const result = request(endpoint, {
      method,
      headers: {
        Authorization: "Bearer fixture",
        "Content-Type": "application/json",
      },
      body: "{}",
    });

    await expect(result).rejects.toBeInstanceOf(TypeError);
    await expect(result).rejects.toMatchObject(error);
    await expect(result).rejects.not.toHaveProperty("cause");
    expect(localFetch).not.toHaveBeenCalled();
  },
);

it("rejects non-string request fields without inspecting their type", async () => {
  const localFetch = vi.fn();
  vi.stubGlobal("fetch", localFetch);
  const request = createAgentSupabaseFetch(localOrigin);
  const override = vi.fn(() => {
    throw new Error("fixture detail");
  });
  const value = new Proxy({}, { getPrototypeOf: override });

  for (const init of [{ method: value }, { body: value }]) {
    const result = request(endpoint, init as unknown as RequestInit);
    await expect(result).rejects.toBeInstanceOf(TypeError);
    await expect(result).rejects.toMatchObject(error);
    await expect(result).rejects.not.toHaveProperty("cause");
  }
  expect(override).not.toHaveBeenCalled();
  expect(localFetch).not.toHaveBeenCalled();
});

it("rejects hidden or dynamic request options before dispatch", async () => {
  const localFetch = vi.fn();
  vi.stubGlobal("fetch", localFetch);
  const request = createAgentSupabaseFetch(localOrigin);
  const headers = { Authorization: "Bearer fixture" };
  const accessor = vi.fn(() => "GET");
  const proxyRead = vi.fn(() => "sha256-fixture");
  const cases = [
    Object.setPrototypeOf({ headers }, { integrity: "sha256-fixture" }),
    Object.defineProperty({ headers }, "integrity", {
      value: "sha256-fixture",
    }),
    Object.defineProperty({ headers }, "method", { get: accessor }),
    new Proxy({ headers }, { get: proxyRead }),
    { headers, [Symbol("option")]: true },
  ];
  for (const init of cases) {
    const failed = request(endpoint, init);
    await expect(failed).rejects.toBeInstanceOf(TypeError);
    await expect(failed).rejects.toMatchObject(error);
    await expect(failed).rejects.not.toHaveProperty("cause");
  }
  expect(localFetch).not.toHaveBeenCalled();
  expect(accessor).not.toHaveBeenCalled();
  expect(proxyRead).not.toHaveBeenCalled();
});

it("rejects malformed or shadowed signals before dispatch", async () => {
  const localFetch = vi.fn();
  vi.stubGlobal("fetch", localFetch);
  const request = createAgentSupabaseFetch(localOrigin);
  const override = vi.fn(() => {
    throw new Error("fixture detail", { cause: new Error("fixture") });
  });
  const genuine = new AbortController().signal;
  const signals = [
    Object.create(AbortSignal.prototype) as AbortSignal,
    Object.create(
      AbortSignal.prototype,
      Object.getOwnPropertyDescriptors(genuine),
    ) as AbortSignal,
    Object.defineProperty(genuine, "aborted", { get: override }),
    Object.defineProperty(new AbortController().signal, "addEventListener", {
      get: override,
    }),
    new Proxy(new AbortController().signal, { get: override }),
  ];

  for (const signal of signals) {
    const result = request(endpoint, { signal });
    await expect(result).rejects.toBeInstanceOf(TypeError);
    await expect(result).rejects.toMatchObject(error);
    await expect(result).rejects.not.toHaveProperty("cause");
  }
  expect(override).not.toHaveBeenCalled();
  expect(localFetch).not.toHaveBeenCalled();
});

it("preserves native abort state across local dispatch and streaming", async () => {
  const cancel = vi.fn();
  const upstream = new Response(new ReadableStream({ cancel }));
  const localFetch = vi.fn<typeof fetch>().mockResolvedValue(upstream);
  vi.stubGlobal("fetch", localFetch);
  const request = createAgentSupabaseFetch(localOrigin);
  const reason = new Error("fixture detail", { cause: new Error("fixture") });

  const stopped = request(endpoint, { signal: AbortSignal.abort(reason) });
  await expect(stopped).rejects.toMatchObject(aborted);
  await expect(stopped).rejects.not.toHaveProperty("cause");
  expect(localFetch).not.toHaveBeenCalled();

  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal]);
  const response = await request(endpoint, { signal });
  const forwarded = localFetch.mock.calls[0]?.[1]?.signal;
  expect(forwarded).toBeInstanceOf(AbortSignal);
  expect(forwarded).not.toBe(signal);
  const override = vi.fn(() => {
    throw reason;
  });
  Object.defineProperty(signal, "aborted", { get: override });
  signal.dispatchEvent(new Event("abort"));
  expect(forwarded?.aborted).toBe(false);

  controller.abort(reason);
  const reading = response.text();
  await expect(reading).rejects.toMatchObject(aborted);
  await expect(reading).rejects.not.toHaveProperty("cause");
  expect(forwarded?.reason).toMatchObject(aborted);
  expect(forwarded?.reason).not.toHaveProperty("cause");
  expect(override).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledOnce();
});

it("forwards a native deadline while local fetch awaits headers", async () => {
  const localFetch = vi.fn<typeof fetch>();
  localFetch.mockImplementation(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) throw new Error("Missing transport signal");
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  vi.stubGlobal("fetch", localFetch);
  const request = createAgentSupabaseFetch(localOrigin);
  const result = request(endpoint, { signal: AbortSignal.timeout(0) });
  await expect(result).rejects.toMatchObject(aborted);
  await expect(result).rejects.not.toHaveProperty("cause");
  expect(localFetch).toHaveBeenCalledOnce();
});

it("uses the local fetch and redacts failures", async () => {
  const rawError = new Error("fixture detail", { cause: new Error("fixture") });
  const encoded = new Response("fixture", {
    headers: { "Content-Encoding": "gzip" },
  });
  const localFetch = vi
    .fn()
    .mockResolvedValueOnce(new Response("fixture", { status: 401 }))
    .mockRejectedValueOnce(rawError)
    .mockResolvedValueOnce(encoded);
  vi.stubGlobal("fetch", localFetch);
  const signal = new AbortController().signal;
  const request = createAgentSupabaseFetch(localOrigin);
  const reply = await request(
    endpoint,
    Object.defineProperty({ signal }, "headers", {
      value: { Authorization: "Bearer fixture" },
    }),
  );
  expect(reply.status).toBe(401);
  expect(await reply.text()).toBe("fixture");
  expect(localFetch).toHaveBeenCalledWith(new URL(endpoint), {
    method: "GET",
    headers: new Headers({
      "Accept-Encoding": "identity",
      Authorization: "Bearer fixture",
      "Cache-Control": "no-store, no-cache",
    }),
    body: undefined,
    cache: "no-store",
    redirect: "error",
    signal: expect.any(AbortSignal),
  });
  const unavailable = request(endpoint);
  await expect(unavailable).rejects.toMatchObject(error);
  await expect(unavailable).rejects.not.toHaveProperty("cause");
  await expect(request(endpoint)).rejects.toMatchObject(error);
});

describe.skipIf(process.platform !== "linux")("native verified HTTPS", () => {
  let directory: string;
  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), "opencharter-agent-https-"));
    const identities = [
      ["trusted", "DNS:localhost"],
      ["untrusted", "IP:127.0.0.1"],
    ];
    for (const [name, identity] of identities) {
      execFileSync(
        "openssl",
        [
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-keyout",
          join(directory, name + ".key"),
          "-out",
          join(directory, name + ".crt"),
          "-days",
          "1",
          "-subj",
          "/CN=OpenCharter fixture",
          "-addext",
          "subjectAltName=" + identity,
        ],
        { stdio: "ignore", timeout: 5000 },
      );
    }
  }, 15_000);

  afterAll(() => {
    if (directory) rmSync(directory, { force: true, recursive: true });
  });

  const scenarios = ["warmPool", "verifiedPeer", "streamedReplies"];
  const cases = ["agent", "standalone"].flatMap((client) =>
    scenarios.map((scenario) => ({ client, scenario })),
  );

  it.each(cases)(
    "$client $scenario",
    ({ client, scenario }) => {
      const fixture = fileURLToPath(
        new URL("./agent-verified-fetch.fixture.ts", import.meta.url),
      );
      const child = spawnSync(
        process.execPath,
        [
          "--no-warnings",
          "--dns-result-order=ipv4first",
          fixture,
          scenario,
          directory,
          client,
        ],
        {
          env: { NODE_EXTRA_CA_CERTS: join(directory, "trusted.crt") },
          timeout: 8000,
        },
      );
      expect(child.status).toBe(0);
      expect(child.stdout?.length).toBe(0);
      expect(child.stderr?.length).toBe(0);
    },
    10_000,
  );
});
