import {
  encodeAgentHistoryResponse,
  type AgentHistoryDetail,
  type AgentHistoryRequest,
  type AgentWireRequest,
} from "@opencharter/core";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { checkServerIdentity } from "node:tls";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHistoryWorkerTransport } from "./history/detail/transport.ts";
import { createAgentWorkerTransport } from "./transport.ts";

const { request, connect, startupFixture } = vi.hoisted(() => ({
  request: vi.fn(),
  connect: vi.fn(),
  startupFixture: { installed: false },
}));

vi.mock("@opencharter/core/server/agent-network-diagnostics", () => {
  startupFixture.installed = true;
  return import("../../../../packages/core/src/agent-startup.fixture.ts");
});
vi.mock("server-only", () => ({}));
vi.mock("./run/index.ts", async () => {
  const { AgentRunError } = await import("./run/transport.ts");
  return { AgentRunError };
});
vi.mock("node:http", async (original) => ({
  ...(await original<typeof import("node:http")>()),
  request,
}));
vi.mock("node:https", () => ({ request }));
vi.mock("node:net", async (original) => ({
  ...(await original<typeof import("node:net")>()),
  createConnection: connect,
}));
vi.mock("node:tls", async (original) => ({
  ...(await original<typeof import("node:tls")>()),
  connect,
}));

const id = (digit: string) => digit.repeat(8) + "-0000-4000-8000-000000000000";
const selection: AgentHistoryRequest = {
  runId: id("1"),
  run: {
    kind: "interactive",
    companyId: id("2"),
    userId: id("3"),
    membershipId: id("4"),
    membershipUpdatedAt: "2026-01-01T00:00:00.000001Z",
    workspace: "compliance",
    task: "compliance_obligations",
  },
};
const command = {
  task: "compliance_obligations",
  question: "Review fixture dates?",
} as const;
const submission: AgentWireRequest = {
  version: 1,
  binding: { ...selection, requestId: id("5") },
  command,
};
const detail: AgentHistoryDetail = {
  runId: selection.runId,
  workspace: "compliance",
  task: "compliance_obligations",
  status: "succeeded",
  history: {
    kind: "assistant",
    input: { command, selection: { kind: "list" } },
    tool: {
      status: "completed",
      call: { tool: "read_obligations", input: {} },
    },
    output: { kind: "obligations_answer", obligations: [] },
  },
};
const bearer = "Bearer fixture.claims.signature";
const signal = new AbortController().signal;

beforeEach(() => {
  vi.stubEnv("WEB_AGENT_HISTORY_ENABLED", "1");
  vi.stubEnv("VAULT_WORKER_ORIGIN", "http://127.0.0.1:1");
  vi.stubEnv("WORKER_SECRET", "x".repeat(32));
  request.mockReset();
  connect.mockReset();
});

afterEach(() => vi.unstubAllEnvs());

it.each([
  ["NODE_DEBUG", "non-network-fixture"],
  ["NODE_DEBUG_NATIVE", "fixture"],
  ["SSLKEYLOGFILE", "fixture.keys"],
  ["NODE_OPTIONS", "--tls_keylog=fixture.keys"],
])("blocks %s at initialization and dispatch", async (name, value) => {
  const broker = createAgentWorkerTransport();
  const history = createHistoryWorkerTransport();
  vi.stubEnv(name, value);

  expect(createAgentWorkerTransport).toThrow("unavailable");
  expect(createHistoryWorkerTransport).toThrow("unavailable");
  await expect(
    broker(submission, bearer, id("6"), undefined, signal),
  ).rejects.toMatchObject({ code: "unavailable", message: "unavailable" });
  await expect(history(selection, bearer, signal)).rejects.toMatchObject({
    code: "unavailable",
    message: "unavailable",
  });
  expect(request.mock.calls.length).toBe(0);
  expect(connect.mock.calls.length).toBe(0);
});

it.each(["http://127.0.0.1:1", "https://worker.example.invalid"])(
  "allows ordinary broker and history dispatch at %s",
  async (origin) => {
    expect(startupFixture.installed).toBe(true);
    vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
    vi.stubEnv("NODE_OPTIONS", "--enable-source-maps");
    const streamBody = '{"fixture":true}\n';
    request.mockImplementation(() => {
      const outgoing = new EventEmitter();
      return Object.assign(outgoing, {
        end: () => {
          const response = Object.assign(
            Readable.from([Buffer.from(streamBody)]),
            {
              statusCode: 200,
              httpVersion: "1.1",
              headersDistinct: {
                "content-type": ["application/x-ndjson"],
                "cache-control": ["no-store"],
                "content-length": [String(Buffer.byteLength(streamBody))],
              },
              rawTrailers: [],
              complete: true,
            },
          );
          outgoing.emit("response", response);
        },
      });
    });

    const payload = encodeAgentHistoryResponse(selection, detail)!;
    const headers = Buffer.from(
      [
        "HTTP/1.1 200 OK",
        "Content-Type: application/json; charset=utf-8",
        "Content-Length: " + payload.length,
        "Cache-Control: no-store",
        "X-Content-Type-Options: nosniff",
        "",
        "",
      ].join("\r\n"),
    );
    const socket = Readable.from([Buffer.concat([headers, payload])]);
    const write = vi.fn(() => true);
    connect.mockReturnValue(Object.assign(socket, { write }));

    const stream = await createAgentWorkerTransport()(
      submission,
      bearer,
      id("6"),
      undefined,
      signal,
    );
    await expect(new Response(stream).text()).resolves.toBe(streamBody);
    await expect(
      createHistoryWorkerTransport()(selection, bearer, signal),
    ).resolves.toEqual(detail);
    expect(request.mock.calls.length).toBe(1);
    expect(connect.mock.calls.length).toBe(1);
    expect(write.mock.calls.length).toBe(2);
    const https = origin.startsWith("https:");
    const options = request.mock.calls[0][1];
    expect(options.rejectUnauthorized).toBe(https ? true : undefined);
    expect(options.checkServerIdentity === checkServerIdentity).toBe(https);
    expect(connect.mock.calls[0][0].rejectUnauthorized).toBe(
      https ? true : undefined,
    );
  },
);
