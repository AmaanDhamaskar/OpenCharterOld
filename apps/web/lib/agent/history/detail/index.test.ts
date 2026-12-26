import {
  agentHistoryLimits,
  agentHistoryPath,
  encodeAgentHistoryResponse,
  type AgentHistoryDetail,
  type AgentHistoryRequest,
} from "@opencharter/core";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readAgentHistoryDetail } from "./index.ts";

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock(
  "@opencharter/core/server/agent-network-diagnostics",
  () => import("../../../../../../packages/core/src/agent-startup.fixture.ts"),
);
vi.mock("server-only", () => ({}));
vi.mock("@opencharter/core/server/agent-verified-fetch", () => ({
  createAgentSupabaseFetch: () => (input: URL, init: RequestInit) =>
    fetch(input, { ...init, redirect: "error" }),
}));
vi.mock("../../../auth/config.ts", () => ({
  supabaseConfig: () => ({ url: "https://supabase.example", key: "test-key" }),
}));
vi.mock("../../../auth/session.ts", () => ({
  getEquityWorkerSession: getSession,
}));

const id = (digit: number) => "00000000-0000-4000-8000-00000000000" + digit;
const companyId = id(1);
const actorId = id(2);
const memberId = id(3);
const runId = id(4);
const membershipUpdatedAt = "2026-01-01T00:00:00.000001Z";
const input = {
  companyId,
  workspace: "compliance",
  task: "compliance_obligations",
  runId,
} as const;
const selection = {
  run: {
    companyId,
    userId: actorId,
    membershipId: memberId,
    membershipUpdatedAt,
    kind: "interactive",
    task: input.task,
    workspace: input.workspace,
  },
  runId,
} satisfies AgentHistoryRequest;
const detail = {
  runId,
  workspace: input.workspace,
  task: input.task,
  status: "succeeded",
  history: {
    kind: "assistant",
    input: {
      command: { task: "compliance_obligations", question: "Review dates?" },
      selection: { kind: "list" },
    },
    tool: {
      status: "completed",
      call: { tool: "read_obligations", input: {} },
    },
    output: { kind: "obligations_answer", obligations: [] },
  },
} satisfies AgentHistoryDetail;
const bearer = "Bearer fixture.claims.signature";
const broker = "f".repeat(32);
const mediaType = "application/json; charset=utf-8";
const payload = Buffer.from(encodeAgentHistoryResponse(selection, detail)!);

let grantLive: boolean;
let server: Server | undefined;
const requested = vi.fn();
const readRun = vi.fn();

function session() {
  return {
    status: "authorized",
    companyId,
    bearer,
    expiry: Date.now() + 60_000,
    verified: { user: { id: actorId } },
  };
}

beforeEach(() => {
  grantLive = true;
  getSession.mockReset().mockResolvedValue(session());
  requested.mockReset();
  readRun.mockReset();
  vi.stubEnv("WEB_AGENT_HISTORY_ENABLED", "1");
  vi.stubEnv("WORKER_SECRET", broker);
  vi.stubEnv("VAULT_WORKER_ORIGIN", "http://127.0.0.1:1");
  vi.stubGlobal("fetch", async (url: URL) => {
    if (url.pathname === "/rest/v1/memberships") {
      return Response.json([
        {
          id: memberId,
          user_id: actorId,
          company_id: companyId,
          updated_at: membershipUpdatedAt,
          role: "finance",
          workspace_scopes: ["compliance"],
        },
      ]);
    }
    expect(url.pathname).toBe("/rest/v1/rpc/read_agent_run");
    await readRun();
    if (!grantLive) return new Response(null, { status: 403 });
    return Response.json([
      {
        run_id: runId,
        workspace_scope: input.workspace,
        task: input.task,
        status: detail.status,
        created_at: "2026-01-01T00:00:01.000001Z",
      },
    ]);
  });
});

afterEach(async () => {
  if (server) {
    const closing = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closing;
    server = undefined;
  }
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function worker(reply: (socket: Socket) => void) {
  server = createServer(async (request) => {
    const chunks: Buffer[] = [];
    for await (const value of request) chunks.push(value);
    requested({
      url: request.url,
      method: request.method,
      version: request.httpVersion,
      headers: request.headersDistinct,
      body: Buffer.concat(chunks).toString("utf8"),
    });
    reply(request.socket);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fixture");
  vi.stubEnv("VAULT_WORKER_ORIGIN", "http://127.0.0.1:" + address.port);
}

function responseHeader(length = payload.byteLength, extra: string[] = []) {
  return [
    "HTTP/1.1 200 OK",
    "Content-Type: " + mediaType,
    "Content-Length: " + length,
    "Cache-Control: no-store",
    "X-Content-Type-Options: nosniff",
    ...extra,
    "",
    "",
  ].join("\r\n");
}

function response(bytes = payload) {
  return Buffer.concat([Buffer.from(responseHeader(bytes.byteLength)), bytes]);
}

function emptyResponse(status: number, extra = "") {
  return (
    "HTTP/1.1 " +
    status +
    " Response\r\nCache-Control: no-store\r\nContent-Length: 0\r\n" +
    extra +
    "\r\n"
  );
}

function read(signal = new AbortController().signal) {
  return readAgentHistoryDetail(input, signal);
}

it("sends exactly the pinned T132 selection and releases only the bound public detail", async () => {
  await worker((socket) => {
    const reply = response();
    socket.write(reply.subarray(0, 11));
    socket.end(reply.subarray(11));
  });
  await expect(read()).resolves.toEqual(detail);
  expect(requested).toHaveBeenCalledTimes(2);
  const expected = JSON.stringify(selection);
  expect(requested).toHaveBeenCalledWith({
    url: agentHistoryPath,
    method: "POST",
    version: "1.1",
    headers: {
      host: [new URL(process.env.VAULT_WORKER_ORIGIN!).host],
      authorization: [bearer],
      "x-opencharter-worker-secret": [broker],
      "content-type": [mediaType],
      "content-length": [String(Buffer.byteLength(expected))],
      accept: [mediaType],
      "accept-encoding": ["identity"],
      "cache-control": ["no-store"],
      connection: ["close"],
    },
    body: expect.any(String),
  });
  expect(requested.mock.calls[1]).toEqual(requested.mock.calls[0]);
  const sent: string = requested.mock.calls[0][0].body;
  const parsed: unknown = JSON.parse(sent);
  expect(parsed).toEqual(selection);
  expect(sent).toBe(JSON.stringify(parsed));
  expect(getSession).toHaveBeenCalledTimes(4);
  expect(readRun).toHaveBeenCalledTimes(4);
});

it.each([
  ["WEB_AGENT_HISTORY_ENABLED", undefined],
  ["WEB_AGENT_HISTORY_ENABLED", "true"],
  ["VAULT_WORKER_ORIGIN", undefined],
  ["VAULT_WORKER_ORIGIN", "http://localhost:8800"],
  ["VAULT_WORKER_ORIGIN", "http://127.0.0.1:8800/suffix"],
  ["WORKER_SECRET", undefined],
  ["WORKER_SECRET", "short"],
] as const)("fails closed for invalid %s configuration", async (key, value) => {
  vi.stubEnv(key, value);
  await expect(read()).rejects.toThrow(/^unavailable$/u);
  expect(getSession).not.toHaveBeenCalled();
  expect(requested).not.toHaveBeenCalled();
});

it.each([
  "Bearer not-a-jwt",
  "Bearer a." + "b".repeat(agentHistoryLimits.bearerUnits) + ".c",
])("requires a bounded ASCII viewer bearer", async (credential) => {
  getSession.mockResolvedValue({ ...session(), bearer: credential });
  await worker(() => {});
  await expect(read()).rejects.toThrow(/^unauthenticated$/u);
  expect(requested).not.toHaveBeenCalled();
});

it("denies a company mismatch before contacting the worker", async () => {
  getSession.mockResolvedValue({ ...session(), companyId: id(9) });
  await worker(() => {});
  await expect(read()).rejects.toThrow(/^forbidden$/u);
  expect(requested).not.toHaveBeenCalled();
});

it("denies a grant revoked during the worker wait", async () => {
  await worker((socket) => {
    grantLive = false;
    socket.end(response());
  });
  await expect(read()).rejects.toThrow(/^forbidden$/u);
  expect(requested).toHaveBeenCalledTimes(1);
  expect(readRun).toHaveBeenCalledTimes(3);
});

it("denies detail when a source becomes ineligible during the final web grant wait", async () => {
  let eligible = true;
  readRun.mockImplementation(async () => {
    if (readRun.mock.calls.length !== 4) return;
    expect(requested).toHaveBeenCalledTimes(1);
    await new Promise<void>((resolve) => {
      setImmediate(() => {
        eligible = false;
        resolve();
      });
    });
  });
  await worker((socket) => {
    socket.end(eligible ? response() : emptyResponse(403));
  });
  await expect(read()).rejects.toThrow(/^forbidden$/u);
  expect(readRun).toHaveBeenCalledTimes(4);
  expect(requested).toHaveBeenCalledTimes(2);
});

it("withholds detail when the fresh projection differs under the same binding", async () => {
  const changed = Buffer.from(
    encodeAgentHistoryResponse(selection, { ...detail, history: null })!,
  );
  await worker((socket) => {
    socket.end(response(requested.mock.calls.length === 1 ? payload : changed));
  });
  await expect(read()).rejects.toThrow(/^unavailable$/u);
  expect(readRun).toHaveBeenCalledTimes(4);
  expect(requested).toHaveBeenCalledTimes(2);
});

it.each([
  [{ verified: { user: { id: id(9) } } }, "forbidden"],
  [{ bearer: "Bearer new.claims.signature" }, "unauthenticated"],
] as const)(
  "denies a different viewer or session on recheck",
  async (change, code) => {
    const original = session();
    getSession.mockResolvedValue(original);
    await worker((socket) => {
      getSession.mockResolvedValue({ ...original, ...change });
      socket.end(response());
    });
    await expect(read()).rejects.toThrow(new RegExp("^" + code + "$", "u"));
    expect(requested).toHaveBeenCalledTimes(1);
  },
);

it.each([
  { ...selection, run: { ...selection.run, userId: id(9) } },
  { ...selection, run: { ...selection.run, companyId: id(9) } },
  { ...selection, run: { ...selection.run, membershipId: id(9) } },
  {
    ...selection,
    run: {
      ...selection.run,
      membershipUpdatedAt: "2026-01-01T00:00:00.000002Z",
    },
  },
  { ...selection, runId: id(9) },
])(
  "rejects a worker detail bound to a different selection",
  async (binding) => {
    const frame = Buffer.from(
      encodeAgentHistoryResponse(binding, { ...detail, runId: binding.runId })!,
    );
    await worker((socket) => socket.end(response(frame)));
    await expect(read()).rejects.toThrow(/^unavailable$/u);
    expect(readRun).toHaveBeenCalledTimes(2);
  },
);

it.each([
  [
    "duplicate member",
    Buffer.from(
      payload.toString().replace('"version":1', '"version":1,"version":1'),
    ),
  ],
  [
    "unsupported version",
    Buffer.from(payload.toString().replace('"version":1', '"version":2')),
  ],
  ["trailing JSON whitespace", Buffer.concat([payload, Buffer.from(" ")])],
  ["malformed UTF-8", Buffer.concat([Buffer.from([0xff]), payload])],
  ["UTF-8 BOM", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), payload])],
])("rejects %s in a worker response", async (_name, bytes) => {
  await worker((socket) => socket.end(response(bytes)));
  await expect(read()).rejects.toThrow(/^unavailable$/u);
  expect(readRun).toHaveBeenCalledTimes(2);
});

it.each([
  ["missing length", responseHeader().replace(/Content-Length: \d+\r\n/u, "")],
  [
    "duplicate length",
    responseHeader(payload.byteLength, [
      "Content-Length: " + payload.byteLength,
    ]),
  ],
  ["gzip", responseHeader(payload.byteLength, ["Content-Encoding: gzip"])],
  [
    "transfer encoding",
    responseHeader(payload.byteLength, ["Transfer-Encoding: chunked"]),
  ],
  ["trailer", responseHeader(payload.byteLength, ["Trailer: X-Untrusted"])],
  [
    "duplicate media type",
    responseHeader(payload.byteLength, ["Content-Type: " + mediaType]),
  ],
  [
    "missing nosniff",
    responseHeader().replace("X-Content-Type-Options: nosniff\r\n", ""),
  ],
  ["cacheable response", responseHeader().replace("no-store", "public")],
  ["wrong HTTP version", responseHeader().replace("1.1", "1.0")],
  ["interim response", "HTTP/1.1 100 Continue\r\n\r\n" + responseHeader()],
])("rejects a response with %s", async (_name, header) => {
  await worker((socket) =>
    socket.end(Buffer.concat([Buffer.from(header), payload])),
  );
  await expect(read()).rejects.toThrow(/^unavailable$/u);
});

it("rejects an oversized declaration before the worker sends a body or EOF", async () => {
  await worker((socket) => {
    socket.write(responseHeader(agentHistoryLimits.responseBytes + 1));
  });
  await expect(read()).rejects.toThrow(/^unavailable$/u);
  expect(requested).toHaveBeenCalledTimes(1);
});

it("rejects EOF before the declared length and extra bytes after a complete body", async () => {
  let interrupted = true;
  await worker((socket) => {
    if (interrupted) {
      socket.end(response().subarray(0, -1));
      return;
    }
    socket.write(response());
    // These bytes arrive beyond the complete HTTP frame.
    setImmediate(() => socket.end("unexpected"));
  });
  await expect(read()).rejects.toThrow(/^unavailable$/u);
  interrupted = false;
  await expect(read()).rejects.toThrow(/^unavailable$/u);
  expect(requested).toHaveBeenCalledTimes(2);
});

it.each([
  [401, "forbidden", ""],
  [403, "forbidden", ""],
  [503, "unavailable", ""],
  [307, "unavailable", "Location: /elsewhere\r\n"],
])(
  "maps a worker %i to a fixed error without a retry or redirect",
  async (status, code, extra) => {
    await worker((socket) => socket.end(emptyResponse(status, extra)));
    await expect(read()).rejects.toThrow(new RegExp("^" + code + "$", "u"));
    expect(requested).toHaveBeenCalledTimes(1);
  },
);

it.each([
  ["missing length", emptyResponse(401).replace("Content-Length: 0\r\n", "")],
  ["duplicate length", emptyResponse(403, "Content-Length: 0\r\n")],
  [
    "nonempty body",
    emptyResponse(401).replace("Content-Length: 0", "Content-Length: 1") + "x",
  ],
  ["transfer encoding", emptyResponse(403, "Transfer-Encoding: chunked\r\n")],
  ["content encoding", emptyResponse(401, "Content-Encoding: gzip\r\n")],
])("rejects a worker denial with %s", async (_name, reply) => {
  await worker((socket) => socket.end(reply));
  await expect(read()).rejects.toThrow(/^unavailable$/u);
});

it("rejects bytes sent after an empty denial", async () => {
  await worker((socket) => {
    socket.write(emptyResponse(403));
    setImmediate(() => socket.end("unexpected"));
  });
  await expect(read()).rejects.toThrow(/^unavailable$/u);
});

it("rejects a denial interrupted before EOF", async () => {
  await worker((socket) => {
    socket.write(emptyResponse(401), () => socket.resetAndDestroy());
  });
  await expect(read()).rejects.toThrow(/^unavailable$/u);
});

it.each([
  [1, "caller", "cancelled"],
  [1, "deadline", "timeout"],
  [1, "viewer expiry", "unauthenticated"],
  [2, "deadline", "timeout"],
] as const)("cancels partial reply %i on %s", async (reply, source, code) => {
  const caller = new AbortController();
  const deadline = new AbortController();
  const expiry = new AbortController();
  const nativeTimeout = AbortSignal.timeout;
  const timeouts = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    if (ms === agentHistoryLimits.deadlineMs) return deadline.signal;
    if (ms === 10_000) return nativeTimeout(ms);
    return expiry.signal;
  });
  let announceResponse: (socket: Socket) => void;
  const responding = new Promise<Socket>((resolve) => {
    announceResponse = resolve;
  });
  await worker((socket) => {
    if (requested.mock.calls.length < reply) {
      socket.end(response());
      return;
    }
    socket.write(response().subarray(0, -1));
    announceResponse(socket);
  });

  const checked = expect(read(caller.signal)).rejects.toThrow(
    new RegExp("^" + code + "$", "u"),
  );
  const socket = await responding;
  const closed = new Promise<void>((resolve) => {
    socket.once("close", () => resolve());
  });
  const controller = { caller, deadline, "viewer expiry": expiry }[source];
  controller.abort(new Error("private cancellation reason"));
  await checked;
  await closed;
  expect(readRun).toHaveBeenCalledTimes(reply * 2);
  expect(
    timeouts.mock.calls.filter(([ms]) => ms === agentHistoryLimits.deadlineMs),
  ).toHaveLength(1);
});

it("rejects once the viewer has expired, before releasing a complete reply", async () => {
  const original = session();
  getSession.mockResolvedValue(original);
  await worker((socket) => {
    vi.spyOn(Date, "now").mockReturnValue(original.expiry);
    socket.end(response());
  });
  await expect(read()).rejects.toThrow(/^unauthenticated$/u);
  expect(requested).toHaveBeenCalledTimes(1);
});
