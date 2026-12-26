import { reviewResponseSchema } from "@opencharter/core";
import { request as requestHttp } from "node:http";
import type { RequestOptions } from "node:https";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  decideRequest,
  pages,
  procedures,
  reviewRequest,
  setup,
} from "./term-review-fixtures.ts";

const { readAgentStartupEnvironment } = vi.hoisted(() => ({
  readAgentStartupEnvironment: vi.fn<() => Buffer | undefined>(),
}));

vi.mock("../../../../packages/core/src/agent-startup-env.ts", () => ({
  readAgentStartupEnvironment,
}));

const nativeRequests: { path: string; verifiesCertificate: boolean }[] = [];
const globalHttpsRequests: string[] = [];
let onGatewayResponse: ((path: string) => void) | undefined;

function localGateway(url: URL) {
  const endpoint = new URL(url);
  endpoint.protocol = "http:";
  return endpoint;
}

vi.mock("node:https", async (original) => ({
  ...(await original<typeof import("node:https")>()),
  request(url: URL, options: RequestOptions) {
    if (url.hostname !== "127.0.0.1") throw new Error("Expected loopback");
    const { pathname: path } = url;
    nativeRequests.push({
      path,
      verifiesCertificate: options.rejectUnauthorized === true,
    });
    // The gateway is plaintext. Observe the native HTTPS dispatch options
    // before forwarding the synthetic exchange to the real loopback server.
    const request = requestHttp(localGateway(url), {
      method: options.method,
      agent: false,
      headers: options.headers,
      signal: options.signal,
    });
    request.once("response", () => onGatewayResponse?.(path));
    return request;
  },
}));

const authPath = "/auth/v1/user";
const membershipPath = "/rest/v1/memberships";
const rpcPath = (procedure: string) => "/rest/v1/rpc/" + procedure;
const authorization = [authPath, membershipPath];
const reviewReads = [
  rpcPath(procedures.status),
  rpcPath(procedures.derivative),
  rpcPath(procedures.derivative),
  rpcPath(procedures.decisions),
];
const citationReads = [...authorization, ...reviewReads, reviewReads[0]];
const currentReview = { ...reviewRequest, currentOnly: true };

beforeEach(() => {
  vi.resetModules();
  readAgentStartupEnvironment.mockReturnValue(Buffer.alloc(0));
  nativeRequests.length = 0;
  globalHttpsRequests.length = 0;
  onGatewayResponse = undefined;
  const fetch = globalThis.fetch;
  vi.stubGlobal("fetch", ((input, options) => {
    if (input instanceof URL && input.protocol === "https:") {
      globalHttpsRequests.push(input.pathname);
      return fetch(localGateway(input), options);
    }
    return fetch(input, options);
  }) satisfies typeof fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function expectEmpty(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  await expect(response.text()).resolves.toBe("");
}

it("verifies every credentialed request for a citation", async () => {
  const f = await setup("verified", "https");
  const response = await f.post("review", currentReview);

  expect(response.status).toBe(200);
  expect(reviewResponseSchema.parse(await response.json())).toMatchObject({
    isCurrent: true,
    pageText: pages[1].text,
  });
  expect(f.requests).toEqual(citationReads);
  expect(nativeRequests).toEqual(
    citationReads.map((path) => ({ path, verifiesCertificate: true })),
  );
  expect(globalHttpsRequests).toEqual([]);
});

it.each([
  ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  ["NODE_DEBUG_NATIVE", "https"],
  ["SSLKEYLOGFILE", "synthetic-keylog"],
])("refuses Auth before dispatch with %s set", async (setting, value) => {
  const f = await setup("verified", "https");
  vi.stubEnv(setting, value);

  await expectEmpty(await f.post("review", currentReview), 503);
  expect(f.requests).toEqual([]);
  expect(nativeRequests).toEqual([]);
  expect(globalHttpsRequests).toEqual([]);
  expect(f.unwrapCompanyKey).not.toHaveBeenCalled();
});

it.each([
  [authPath, "NODE_DEBUG_NATIVE", "https", 1],
  [membershipPath, "SSLKEYLOGFILE", "synthetic-keylog", 2],
  [membershipPath, "NODE_TLS_REJECT_UNAUTHORIZED", "0", 2],
  [rpcPath(procedures.decisions), "SSLKEYLOGFILE", "synthetic-keylog", 6],
] as const)(
  "refuses further dispatch after %s when %s changes",
  async (after, setting, value, count) => {
    const f = await setup("verified", "https");
    onGatewayResponse = (path) => {
      if (path === after) vi.stubEnv(setting, value);
    };

    await expectEmpty(await f.post("review", currentReview), 503);
    const dispatched = citationReads.slice(0, count);
    expect(f.requests).toEqual(dispatched);
    expect(nativeRequests.map(({ path }) => path)).toEqual(dispatched);
    expect(globalHttpsRequests).toEqual([]);
    expect(f.unwrapCompanyKey).not.toHaveBeenCalled();
  },
);

it("rejects malformed citation requests before Auth", async () => {
  const f = await setup();

  for (const payload of [
    { ...currentReview, currentOnly: false },
    { ...currentReview, page: 0 },
    { ...currentReview, extra: true },
  ]) {
    await expectEmpty(await f.post("review", payload), 400);
  }
  await expectEmpty(
    await f.post("decide", { ...decideRequest, currentOnly: true }),
    400,
  );
  expect(f.requests).toEqual([]);
});

it("keeps standalone historical review available without procfs", async () => {
  readAgentStartupEnvironment.mockReturnValue(undefined);
  const f = await setup();
  f.access.current = false;

  const [protectedResponse, standalone] = await Promise.all([
    f.post("review", currentReview),
    f.post("review", reviewRequest),
  ]);
  await expectEmpty(protectedResponse, 503);
  expect(standalone.status).toBe(200);
  expect(reviewResponseSchema.parse(await standalone.json())).toMatchObject({
    isCurrent: false,
    pageText: pages[1].text,
  });
  expect(f.requests).toEqual([...authorization, ...reviewReads]);
  expect(readAgentStartupEnvironment).toHaveBeenCalled();
});
