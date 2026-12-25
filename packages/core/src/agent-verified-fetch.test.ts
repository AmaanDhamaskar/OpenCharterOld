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
    signal,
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

  it.each(["warmPool", "verifiedPeer", "streamedReplies"])(
    "%s",
    (scenario) => {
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
