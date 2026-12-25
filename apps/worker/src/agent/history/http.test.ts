import {
  agentHistoryLimits,
  agentHistoryPath,
  agentHistoryResponseSchema,
  encodeAgentHistoryRequest,
  parseAgentHistoryResponse,
  type AgentHistoryDetail,
} from "@opencharter/core";
import { EventEmitter, once } from "node:events";
import type { Server } from "node:http";
import { createConnection, type AddressInfo } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { createHealthServer } from "../../health.ts";
import { historyMediaType } from "./http-request.ts";
import type { AgentHistoryRouteOptions } from "./http.ts";

type Worker = NonNullable<AgentHistoryRouteOptions["worker"]>;
const secret = "fictional_history_transport_secret";
const id = (end: string) => "00000000-0000-4000-8000-00000000000" + end;
const selection = {
  run: {
    kind: "interactive",
    companyId: id("1"),
    userId: id("2"),
    membershipId: id("3"),
    membershipUpdatedAt: "2026-12-01T00:00:00.000001Z",
    workspace: "equity",
    task: "equity_cap_table",
  },
  runId: id("4"),
} as const;
const detail = {
  runId: selection.runId,
  workspace: selection.run.workspace,
  task: selection.run.task,
  status: "running",
  history: null,
} as const;
const encoded = encodeAgentHistoryRequest(selection);
if (!encoded) throw new Error("Invalid synthetic test selection");
const body = Buffer.from(encoded);

function bearer(exp = Math.floor(Date.now() / 1000) + 300) {
  const payload = Buffer.from(
    JSON.stringify({
      sub: selection.run.userId,
      session_id: id("5"),
      exp,
      role: "authenticated",
      is_anonymous: false,
    }),
  ).toString("base64url");
  return "Bearer e30." + payload + ".fictional";
}

const servers = new Set<Server>();
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    [...servers].map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    ),
  );
  servers.clear();
});

function listen(options: AgentHistoryRouteOptions) {
  return listenOnLoopback(createHealthServer({}, {}, {}, {}, {}, options));
}

async function listenOnLoopback(server: Server) {
  servers.add(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

function request({
  start = "POST " + agentHistoryPath + " HTTP/1.1",
  content = body,
  headers = {},
  extra = [],
}: {
  start?: string;
  content?: Buffer;
  headers?: Record<string, string | undefined>;
  extra?: string[];
} = {}) {
  const fields = {
    Host: "127.0.0.1",
    Authorization: bearer(),
    "X-OpenCharter-Worker-Secret": secret,
    "Content-Type": historyMediaType,
    "Content-Length": String(content.byteLength),
    Connection: "close",
    ...headers,
  };
  const lines = Object.entries(fields).flatMap(([name, value]) =>
    value === undefined ? [] : [name + ": " + value],
  );
  return Buffer.concat([
    Buffer.from([start, ...lines, ...extra, "", ""].join("\r\n")),
    content,
  ]);
}

function connect(port: number) {
  const socket = createConnection({ host: "127.0.0.1", port });
  socket.setTimeout(3_000, () => socket.destroy(new Error("Test timed out")));
  return socket;
}

async function exchange(port: number, bytes = request(), endUpload = false) {
  const socket = connect(port);
  if (endUpload) socket.end(bytes);
  else socket.write(bytes);
  const chunks: Buffer[] = [];
  for await (const chunk of socket) chunks.push(chunk);
  expect(socket.readableEnded).toBe(true);
  return splitResponse(Buffer.concat(chunks));
}

function splitResponse(response: Buffer) {
  const boundary = response.indexOf("\r\n\r\n");
  expect(boundary).toBeGreaterThan(0);
  return {
    headers: response.subarray(0, boundary).toString("ascii").toLowerCase(),
    body: response.subarray(boundary + 4),
  };
}

function expectFailure(
  response: Awaited<ReturnType<typeof exchange>>,
  status: number,
) {
  expect(response.headers).toMatch(new RegExp("^http/1.1 " + status + " "));
  expect(response.headers).toContain("\r\ncache-control: no-store");
  expect(response.headers).toContain("\r\ncontent-length: 0");
  expect(response.body.byteLength).toBe(0);
}

it("returns exactly one bound projection with a clean EOF", async () => {
  const read = vi.fn<Worker["read"]>(async () => detail);
  const port = await listen({ worker: { brokerSecret: secret, read } });
  const response = await exchange(port);
  expect(response.headers).toMatch(/^http\/1\.1 200 /u);
  expect(response.headers).toContain("\r\nconnection: close");
  expect(response.headers).toContain("\r\ncache-control: no-store");
  expect(response.headers).toContain("\r\ncontent-type: " + historyMediaType);
  expect(response.headers).toContain("\r\nx-content-type-options: nosniff");
  expect(response.headers).toContain(
    "\r\ncontent-length: " + response.body.byteLength,
  );
  expect(parseAgentHistoryResponse(response.body, selection)).toEqual(detail);
  expect(read).toHaveBeenCalledOnce();
  expect(read.mock.calls[0][0].selection).toEqual(selection);
});

it("rejects a queued history response before reading history", async () => {
  const read = vi.fn<Worker["read"]>(async () => detail);
  const lifecycle = new EventEmitter();
  const release = once(lifecycle, "release");
  const dispatched = once(lifecycle, "dispatched");
  const server = createHealthServer(
    {
      authorize: async (identity) => ({ status: 200, identity }),
      handlers: {
        search: async () => {
          await release;
          return { status: 200, body: {} };
        },
      },
    },
    {},
    {},
    {},
    {},
    { worker: { brokerSecret: secret, read } },
  );
  server.on("request", (incoming, response) => {
    if (incoming.url === agentHistoryPath)
      lifecycle.emit("dispatched", response.socket === null);
  });
  const vault = request({
    start: "POST /vault HTTP/1.1",
    content: Buffer.from(
      JSON.stringify({
        companyId: selection.run.companyId,
        userId: selection.run.userId,
        operation: "search",
        payload: {},
      }),
    ),
    headers: { Connection: "keep-alive" },
  });
  const port = await listenOnLoopback(server);
  const pending = exchange(port, Buffer.concat([vault, request()]));
  try {
    await expect(Promise.race([dispatched, pending])).resolves.toEqual([true]);
  } finally {
    lifecycle.emit("release");
  }
  const first = await pending;
  expect(first.headers).toMatch(/^http\/1\.1 200 /u);
  expect(first.headers).toContain("\r\ncontent-length: 2");
  expect(first.body.subarray(0, 2).toString()).toBe("{}");
  expectFailure(splitResponse(first.body.subarray(2)), 503);
  expect(read).not.toHaveBeenCalled();
});

it("sends an empty parser failure on a reused connection", async () => {
  const read = vi.fn<Worker["read"]>(async () => detail);
  const port = await listen({ worker: { brokerSecret: secret, read } });
  const socket = connect(port);
  socket.write("HEAD /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
  const chunks: Buffer[] = [];
  let sent = false;
  for await (const chunk of socket) {
    chunks.push(chunk);
    if (!sent && Buffer.concat(chunks).includes("\r\n\r\n")) {
      sent = true;
      socket.write(request({ extra: ["Malformed-Header"] }));
    }
  }
  expect(socket.readableEnded).toBe(true);
  const first = splitResponse(Buffer.concat(chunks));
  expect(first.headers).toMatch(/^http\/1\.1 200 /u);
  expectFailure(splitResponse(first.body), 400);
  expect(read).not.toHaveBeenCalled();
});

it("rejects the parser header ceiling before reading history", async () => {
  const read = vi.fn<Worker["read"]>(async () => detail);
  const port = await listen({ worker: { brokerSecret: secret, read } });
  // The request helper adds six headers, for 999 fields before the last one.
  const extra = Array.from({ length: 993 }, () => "X-Fixture: a");
  expectFailure(
    await exchange(port, request({ extra: [...extra, "X-Fixture: a"] })),
    400,
  );
  expect(read).not.toHaveBeenCalled();

  const response = await exchange(port, request({ extra }));
  expect(response.headers).toMatch(/^http\/1\.1 200 /u);
  expect(read).toHaveBeenCalledOnce();
});

it("rejects ambiguous framing and invalid credentials", async () => {
  const read = vi.fn<Worker["read"]>(async () => detail);
  const port = await listen({ worker: { brokerSecret: secret, read } });
  const cases = [
    [405, request({ start: "GET " + agentHistoryPath + " HTTP/1.1" })],
    [400, request({ start: "POST " + agentHistoryPath + "?a=1 HTTP/1.1" })],
    [400, request({ start: "POST " + agentHistoryPath + " HTTP/1.0" })],
    [400, request({ headers: { Host: undefined } })],
    [400, request({ extra: ["Content-Length: 1"] })],
    [400, request({ extra: ["Transfer-Encoding: chunked"] })],
    [
      400,
      request({
        headers: { "Content-Length": undefined },
        content: Buffer.alloc(0),
      }),
    ],
    [400, request({ content: Buffer.alloc(0) })],
    [400, request({ extra: ["Cookie: session=fictional"] })],
    [400, request({ extra: ["Expect: 100-continue"] })],
    [400, request({ extra: ["Trailer: Digest"] })],
    [400, request({ extra: ["X-OpenCharter-Agent-Session: " + id("5")] })],
    [400, request({ extra: ["X-OpenCharter-Agent-Mode: start"] })],
    [400, request({ extra: ["X-OpenCharter-Agent-Selection: {}"] })],
    [401, request({ headers: { Authorization: undefined } })],
    [401, request({ headers: { Authorization: "Bearer invalid" } })],
    [401, request({ headers: { Authorization: bearer(1) } })],
    [401, request({ extra: ["Authorization: " + bearer()] })],
    [401, request({ headers: { "X-OpenCharter-Worker-Secret": undefined } })],
    [
      401,
      request({
        headers: {
          "X-OpenCharter-Worker-Secret": secret.replace(
            "fictional",
            "incorrect",
          ),
        },
      }),
    ],
    [401, request({ extra: ["X-OpenCharter-Worker-Secret: " + secret] })],
    [
      413,
      request({
        headers: {
          "Content-Length": String(agentHistoryLimits.requestBytes + 1),
        },
        content: Buffer.alloc(0),
      }),
    ],
    [415, request({ headers: { "Content-Type": "application/json" } })],
    [415, request({ extra: ["Content-Type: " + historyMediaType] })],
    [415, request({ extra: ["Content-Encoding: gzip"] })],
  ] as const;
  for (const [status, bytes] of cases) {
    expectFailure(await exchange(port, bytes), status);
  }
  expect(read).not.toHaveBeenCalled();
});

it("rejects corrupt, noncanonical and partial request bodies", async () => {
  const read = vi.fn<Worker["read"]>(async () => detail);
  const port = await listen({ worker: { brokerSecret: secret, read } });
  const cases = [
    Buffer.from([0xff]),
    Buffer.from("{}"),
    Buffer.from(JSON.stringify({ ...selection, originalSessionId: id("5") })),
    Buffer.from('{"runId":"' + id("6") + '",' + body.toString().slice(1)),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]),
    Buffer.concat([body, Buffer.from("\n")]),
  ];
  for (const content of cases) {
    expectFailure(await exchange(port, request({ content })), 400);
  }
  expectFailure(
    await exchange(
      port,
      request({
        content: body.subarray(0, -1),
        headers: { "Content-Length": String(body.byteLength) },
      }),
      true,
    ),
    400,
  );
  expect(read).not.toHaveBeenCalled();
});

it("withholds disabled and substituted detail", async () => {
  expectFailure(await exchange(await listen({})), 503);
  const read = vi
    .fn<Worker["read"]>()
    .mockResolvedValueOnce({ ...detail, runId: id("6") });
  const port = await listen({ worker: { brokerSecret: secret, read } });
  expectFailure(await exchange(port), 503);
});

it("withholds valid detail over the UTF-8 response limit", async () => {
  const asOf = "2026-01-01";
  const question = { kind: "outstanding" } as const;
  const label = "界".repeat(180);
  const oversized: AgentHistoryDetail = {
    ...detail,
    status: "succeeded",
    history: {
      kind: "assistant",
      input: {
        command: {
          task: "equity_cap_table",
          asOf,
          revision: "2",
          question,
          output: "answer",
        },
        selection: null,
      },
      tool: {
        status: "completed",
        call: { tool: "read_cap_table", input: { asOf } },
      },
      output: {
        kind: "ledger_answer",
        ledger: {
          question,
          value: { unit: "shares", shares: "1000000" },
          evidence: {
            revision: "2",
            asOf,
            lines: Array.from({ length: 128 }, (_, index) => ({
              rowId: label + index,
              ocfId: label + index,
              objectType: "STOCK_ISSUANCE",
              postedRevision: "1",
              position: index + 1,
              kind: "answer",
            })),
          },
        },
      },
    },
  };
  const reply = { version: 1, binding: selection, detail: oversized };
  expect(agentHistoryResponseSchema.safeParse(reply).success).toBe(true);
  const json = JSON.stringify(reply);
  expect(json.length).toBeLessThan(agentHistoryLimits.responseBytes);
  expect(Buffer.byteLength(json)).toBeGreaterThan(
    agentHistoryLimits.responseBytes,
  );

  const read = vi.fn<Worker["read"]>(async () => oversized);
  const port = await listen({ worker: { brokerSecret: secret, read } });
  expectFailure(await exchange(port), 503);
  expect(read).toHaveBeenCalledOnce();
});

it("cancels an in-flight read when the client disconnects", async () => {
  const lifecycle = new EventEmitter();
  const started = once(lifecycle, "started");
  const stopped = once(lifecycle, "stopped");
  const read: Worker["read"] = ({ signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener(
        "abort",
        () => {
          lifecycle.emit("stopped");
          reject(new Error());
        },
        { once: true },
      );
      lifecycle.emit("started");
    });

  const port = await listen({ worker: { brokerSecret: secret, read } });
  const socket = createConnection({ host: "127.0.0.1", port });
  socket.write(request());
  try {
    await started;
  } finally {
    socket.destroy();
  }
  await stopped;
});

it("applies the same deadline to uploads and verification", async () => {
  const read: Worker["read"] = ({ signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error()), {
        once: true,
      });
    });
  const options = { worker: { brokerSecret: secret, read }, deadlineMs: 100 };
  const server = createHealthServer({}, {}, {}, {}, {}, options);
  expect(server.requestTimeout).toBe(25_000);
  const port = await listenOnLoopback(server);
  const partial = request({
    content: body.subarray(0, -1),
    headers: { "Content-Length": String(body.byteLength) },
  });
  expectFailure(await exchange(port, partial), 503);
  expectFailure(await exchange(port), 503);
});

it("checks expiry again before encoding detail", async () => {
  const now = Date.now();
  const expires = Math.floor(now / 1000) + 300;
  const read: Worker["read"] = async () => {
    vi.spyOn(Date, "now").mockReturnValue(expires * 1000);
    return detail;
  };
  const port = await listen({ worker: { brokerSecret: secret, read } });
  const bytes = request({ headers: { Authorization: bearer(expires) } });
  expectFailure(await exchange(port, bytes), 401);
});
