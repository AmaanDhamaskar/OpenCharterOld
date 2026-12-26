import {
  agentWireLimits,
  encodeAgentFrame,
  parseAgentRequest,
  type AgentWireEvent,
  type AgentWireRequest,
} from "@opencharter/core";
import { AsyncLocalStorage } from "node:async_hooks";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import {
  confirmClosureSelection,
  openClosureSelection,
} from "../../../lib/agent/closure-selection.ts";
import {
  createAssistantResultReference,
  rememberAssistantRelease,
} from "../../../lib/agent/source/handoff.ts";
import { assistantResultReferenceHeader } from "../../../lib/agent/source/protocol.ts";
import {
  readAssistantBrowserStream,
  type AssistantBrowserEvent,
} from "../../../lib/agent/stream/browser.ts";
import { POST } from "./route.ts";
import { POST as readSource } from "./source/route.ts";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  obligation: vi.fn(),
  version: vi.fn(),
}));
vi.mock(
  "@opencharter/core/server/agent-network-diagnostics",
  () => import("../../../../../packages/core/src/agent-startup.fixture.ts"),
);
vi.mock("server-only", () => ({}));
vi.mock("../../../lib/auth/session.ts", () => ({
  getEquityWorkerSession: mocks.session,
}));
vi.mock("@opencharter/core/server/agent-verified-fetch", () => ({
  createAgentSupabaseFetch: () => (input: URL, init: RequestInit) =>
    fetch(input, { ...init, redirect: "error" }),
}));
vi.mock("../../../lib/compliance/operations.ts", () => ({
  getObligation: mocks.obligation,
}));

vi.mock("../../../lib/vault/listing.ts", () => ({
  getVaultVersion: mocks.version,
}));

const id = (value: number) =>
  "00000000-0000-4000-8000-" + String(value).padStart(12, "0");
const company = id(1);
const user = id(2);
const member = id(3);
const session = id(4);
const run = id(5);
const obligation = id(6);
const otherTenant = id(7);
const document = id(8);
const version = id(9);
const action = id(10);
const app = "https://app.example";
const at = "2026-12-01T01:02:03.123456Z";
const workerSecret = "d".repeat(32);
const title = "Fictional obligation";
const input = {
  workspace: "compliance",
  command: {
    task: "compliance_obligations",
    question: "Which fictional obligation is due?",
  },
  complianceSelection: {
    kind: "exact",
    obligationId: obligation,
    revision: 3,
    status: "open",
  },
};
const closure = {
  workspace: "compliance",
  command: {
    task: "compliance_close",
    obligationId: obligation,
    obligationRevision: 3,
    evidence: {
      document_id: document,
      document_version_id: version,
    },
  },
} as const;
const membership = {
  company_id: company,
  user_id: user,
  id: member,
  updated_at: at,
  role: "member",
  workspace_scopes: ["compliance"],
};
const obligationRow = {
  company_id: company,
  rule_reference: "Fictional rule",
  id: obligation,
  revision: 3,
  status: "open",
  title,
  due_on: "2026-12-31",
};
const accepted = { type: "progress", step: "accepted" } as const;
const result = {
  type: "final",
  result: {
    kind: "obligations_answer",
    obligations: [
      {
        obligationId: obligation,
        revision: 3,
        status: "open",
        title,
        dueOn: obligationRow.due_on,
      },
    ],
  },
} satisfies AgentWireEvent;
const denied = { type: "final", result: { kind: "failure", code: "denied" } };

function fixtureIdentity(
  options: { sessionId?: string | null; exp?: number } = {},
) {
  const { sessionId = session, exp = Math.floor(Date.now() / 1000) + 120 } =
    options;
  const claims = Buffer.from(
    JSON.stringify({
      sub: user,
      exp,
      role: "authenticated",
      is_anonymous: false,
      session_id: sessionId,
    }),
  ).toString("base64url");
  return {
    status: "authorized",
    companyId: company,
    bearer: "Bearer fixture." + claims + ".signature",
    expiry: exp * 1000,
    verified: { user: { id: user } },
  };
}

type ObservedRequest = {
  path: string | undefined;
  headers: Record<string, string[] | undefined>;
  request: AgentWireRequest;
};
let observed: ObservedRequest[];
let reply: (request: AgentWireRequest, response: ServerResponse) => void;
let memberRows: unknown;
let readStatus: "succeeded" | "running" | "cancelled";
let expectedTask: "compliance_close" | "compliance_obligations";
let proposal: Response;
let proposalReads: number;
let sessionRevoked: boolean;
let completedEvidence: boolean;
let afterEvidenceGrant: () => void;
let afterCreate: () => void;
let creates: unknown[];
let reads: number;
let origin: string;

const worker = createServer(async (incoming, response) => {
  try {
    const bytes: Buffer[] = [];
    for await (const value of incoming) bytes.push(value);
    const request = parseAgentRequest(Buffer.concat(bytes));
    if (!request) throw new Error();
    observed.push({
      path: incoming.url,
      headers: incoming.headersDistinct,
      request,
    });
    reply(request, response);
  } catch {
    response.destroy();
  }
});

function frame(
  request: AgentWireRequest,
  sequence: number,
  event: AgentWireEvent,
) {
  const bytes = encodeAgentFrame(request, sequence, event);
  if (!bytes) throw new Error("Invalid fixture");
  return bytes;
}

function streamHeaders(response: ServerResponse) {
  response.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-store",
  });
}

const rpc = vi.fn(async (url: URL, init: RequestInit) => {
  const fetchHeaders = new Headers(init.headers);
  expect(fetchHeaders.get("authorization")).toBe(
    mocks.session.getMockImplementation()?.().bearer,
  );
  if (url.pathname === "/rest/v1/memberships") {
    expect(url.searchParams.get("company_id")).toBe("eq." + company);
    expect(url.searchParams.get("user_id")).toBe("eq." + user);
    if (completedEvidence) afterEvidenceGrant();
    return Response.json(memberRows);
  }
  const args = JSON.parse(String(init.body));
  expect(args).toMatchObject({
    p_company_id: company,
    p_actor_id: user,
    p_membership_id: member,
    p_membership_updated_at: at,
  });
  if (url.pathname === "/rest/v1/rpc/verify_agent_action_proposal") {
    expect(args).toMatchObject({
      p_run_id: run,
      p_request_id: observed[0].request.binding.requestId,
      p_action_id: action,
    });
    expect(args).not.toHaveProperty("p_workspace_scope");
    expect(args).not.toHaveProperty("p_task");
    proposalReads++;
    return proposal.clone();
  }
  expect(args).toMatchObject({
    p_workspace_scope: "compliance",
    p_task: expectedTask,
  });
  const receipt = {
    run_id: run,
    workspace_scope: "compliance",
    task: expectedTask,
    created_at: at,
    status: "queued",
  };
  if (url.pathname === "/rest/v1/rpc/create_agent_run") {
    creates.push(args);
    afterCreate();
    return Response.json([receipt]);
  }
  expect(url.pathname).toBe("/rest/v1/rpc/read_agent_run");
  expect(args.p_run_id).toBe(run);
  reads++;
  if (sessionRevoked) return new Response(null, { status: 403 });
  return Response.json([
    { ...receipt, status: observed.length ? readStatus : "queued" },
  ]);
});

beforeAll(async () => {
  worker.listen(0, "127.0.0.1");
  await once(worker, "listening");
  const address = worker.address();
  if (!address || typeof address === "string") throw new Error();
  origin = "http://127.0.0.1:" + address.port;
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("APP_URL", app);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://data.example");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fictional-public-key");
  vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
  vi.stubEnv("WORKER_SECRET", workerSecret);
  vi.stubGlobal("fetch", rpc);
  observed = [];
  creates = [];
  reads = 0;
  memberRows = [membership];
  readStatus = "succeeded";
  expectedTask = "compliance_obligations";
  proposal = Response.json({}, { status: 403 });
  proposalReads = 0;
  sessionRevoked = false;
  completedEvidence = false;
  afterEvidenceGrant = () => {};
  afterCreate = () => {};
  const current = fixtureIdentity();
  mocks.session.mockImplementation(() => current);
  mocks.obligation.mockImplementation((_input, { bearer }) => {
    expect(bearer).toBe(mocks.session.getMockImplementation()?.().bearer);
    completedEvidence = mocks.obligation.mock.calls.length > 1;
    return obligationRow;
  });
  mocks.version.mockReturnValue({ document: { privileged: false } });
  reply = (request, response) => {
    streamHeaders(response);
    response.write(frame(request, 0, accepted));
    response.end(frame(request, 1, result));
  };
});

afterEach(() => {
  worker.closeAllConnections();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  worker.close();
  await once(worker, "close");
});

function submit(
  options: {
    body?: BodyInit;
    headers?: Record<string, string>;
    search?: string;
    signal?: AbortSignal;
  } = {},
) {
  const init = {
    method: "POST",
    body: options.body ?? JSON.stringify(input),
    headers: {
      Host: "app.example",
      Origin: app,
      "Content-Type": "application/json",
      "Sec-Fetch-Site": "same-origin",
      ...options.headers,
    },
    signal: options.signal,
    duplex: "half",
  };
  return POST(new Request(app + "/api/agent" + (options.search ?? ""), init));
}

async function browserEvents(response: Response) {
  expect(response.status).toBe(200);
  if (!response.body) throw new Error();
  const events: AssistantBrowserEvent[] = [];
  for await (const event of readAssistantBrowserStream(response.body)) {
    events.push(event);
  }
  return events;
}

it("registers once, forwards only verified context and checks T82 after evidence", async () => {
  const response = await submit({
    headers: {
      Authorization: "Bearer ignored-browser-value",
      "X-OpenCharter-Agent-Session": otherTenant,
      "X-OpenCharter-Agent-Mode": "recover",
    },
  });
  const text = await response.clone().text();
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await browserEvents(response)).toEqual([accepted, result]);
  expect(creates).toHaveLength(2);
  expect(creates[1]).toEqual(creates[0]);
  expect(observed).toHaveLength(1);
  expect(observed[0]).toMatchObject({
    path: "/agent/run",
    request: {
      command: input.command,
      binding: {
        runId: run,
        run: {
          companyId: company,
          userId: user,
          membershipId: member,
          membershipUpdatedAt: at,
          workspace: "compliance",
        },
      },
    },
    headers: {
      authorization: [mocks.session.getMockImplementation()?.().bearer],
      "x-opencharter-worker-secret": [workerSecret],
      "x-opencharter-agent-session": [session],
      "x-opencharter-agent-mode": ["start"],
      "x-opencharter-agent-selection": [
        JSON.stringify(input.complianceSelection),
      ],
      "accept-encoding": ["identity"],
    },
  });
  expect(reads).toBe(2);
  expect(mocks.obligation).toHaveBeenCalledTimes(2);
  for (const value of [
    company,
    user,
    session,
    run,
    workerSecret,
    input.command.question,
  ]) {
    expect(text).not.toContain(value);
  }
});

it.each([
  [
    "a cross-origin request",
    { headers: { Origin: "https://elsewhere.example" } },
    403,
  ],
  ["an absent origin", { headers: { Origin: "" } }, 403],
  [
    "a cross-site request",
    { headers: { "Sec-Fetch-Site": "cross-site" } },
    403,
  ],
  ["a mismatched host", { headers: { Host: "other.example" } }, 403],
  ["a query string", { search: "?q=fictional" }, 400],
  ["a simple form body", { headers: { "Content-Type": "text/plain" } }, 415],
  ["a compressed body", { headers: { "Content-Encoding": "gzip" } }, 415],
  ["a nonnumeric length", { headers: { "Content-Length": "8, 8" } }, 400],
  [
    "an oversized content length",
    { headers: { "Content-Length": "8193" } },
    413,
  ],
  [
    "an oversized chunked body",
    { body: "x".repeat(agentWireLimits.requestBytes + 1) },
    413,
  ],
  ["invalid UTF-8", { body: new Uint8Array([255]) }, 400],
  [
    "duplicate command members",
    { body: '{"workspace":"equity","workspace":"compliance"}' },
    400,
  ],
  [
    "browser-supplied authority",
    { body: JSON.stringify({ ...input, companyId: otherTenant }) },
    400,
  ],
  [
    "browser-supplied approval",
    {
      body: JSON.stringify({
        ...input,
        command: { ...input.command, approve: true },
      }),
    },
    400,
  ],
] as const)("rejects %s", async (_name, options, status) => {
  expect((await submit(options)).status).toBe(status);
  expect(observed).toHaveLength(0);
  expect(creates).toHaveLength(0);
});

it.each([
  ["missing session", { status: "unauthenticated" }, 401],
  ["missing current company", { status: "forbidden" }, 403],
  ["expired session", fixtureIdentity({ exp: 1 }), 401],
  ["missing initiating session", fixtureIdentity({ sessionId: null }), 401],
] as const)("does not dispatch with %s", async (_name, identity, status) => {
  mocks.session.mockImplementation(() => identity);
  expect((await submit()).status).toBe(status);
  expect(observed).toHaveLength(0);
});

it.each([
  ["another tenant", [{ ...membership, company_id: otherTenant }]],
  ["removed workspace scope", [{ ...membership, workspace_scopes: [] }]],
  ["role outside Compliance", [{ ...membership, role: "counsel" }]],
  ["missing grant", []],
])("denies a grant for %s before registration", async (_name, rows) => {
  memberRows = rows;
  expect((await submit()).status).toBe(403);
  expect(creates).toHaveLength(0);
  expect(observed).toHaveLength(0);
});

it("rejects a resource selection outside the current record", async () => {
  mocks.obligation.mockReturnValue(undefined);
  expect((await submit()).status).toBe(403);
  expect(creates).toHaveLength(0);
  expect(observed).toHaveLength(0);
});

it("rejects a bearer rotation between registration and dispatch", async () => {
  afterCreate = () => {
    if (creates.length === 2) {
      const rotated = fixtureIdentity({ sessionId: otherTenant });
      mocks.session.mockImplementation(() => rotated);
    }
  };
  expect((await submit()).status).toBe(401);
  expect(observed).toHaveLength(0);
});

it("rechecks live authorization when Next consumes the stream outside the request context", async () => {
  const requestContext = new AsyncLocalStorage<string>();
  const identity = fixtureIdentity();
  mocks.session.mockImplementation(() => {
    expect(requestContext.getStore()).toBe("original request");
    return identity;
  });

  const response = await requestContext.run("original request", () => submit());
  expect(requestContext.getStore()).toBeUndefined();
  expect(await browserEvents(response)).toEqual([accepted, result]);
  expect(reads).toBe(2);
  expect(mocks.obligation).toHaveBeenCalledTimes(2);
});

it("denies final output on a bearer change after evidence reads", async () => {
  afterEvidenceGrant = () => {
    const rotated = fixtureIdentity({ sessionId: otherTenant });
    mocks.session.mockImplementation(() => rotated);
  };
  expect(await browserEvents(await submit())).toEqual([accepted, denied]);
  expect(mocks.obligation).toHaveBeenCalledTimes(2);
  expect(reads).toBe(1);
});

it("rechecks the run after all evidence and denies a cancelled run", async () => {
  readStatus = "cancelled";
  const response = await submit();
  expect(await browserEvents(response)).toEqual([accepted, denied]);

  // T118 would accept the run now if the broker had stored the denied result.
  readStatus = "succeeded";
  await expectUnavailable(response.headers.get(assistantResultReferenceHeader));
  expect(mocks.obligation).toHaveBeenCalledTimes(2);
  expect(reads).toBe(2);
});

it("withholds a forged fact from a correctly bound compromised worker", async () => {
  reply = (request, response) => {
    streamHeaders(response);
    response.write(frame(request, 0, accepted));
    const forged = { ...result.result.obligations[0], title: "Forged record" };
    response.end(
      frame(request, 1, {
        type: "final",
        result: { kind: "obligations_answer", obligations: [forged] },
      }),
    );
  };
  const response = await submit();
  expect(await browserEvents(response)).toEqual([accepted, denied]);
  await expectUnavailable(response.headers.get(assistantResultReferenceHeader));
  expect(mocks.obligation).toHaveBeenCalledTimes(2);
  expect(reads).toBe(1);
});

async function confirmClosure() {
  const target = { companyId: company, obligationId: obligation, revision: 3 };
  const opened = await openClosureSelection(obligation);
  if (!opened) throw new Error("Missing closure scope");
  return confirmClosureSelection(target, opened.authority, document, version);
}

it.each(["session", "grant", "evidence", "obligation", "expiry"])(
  "rejects a confirmed closure when the %s changes before registration",
  async (change) => {
    expectedTask = "compliance_close";
    const closureConfirmation = await confirmClosure();
    const body = {
      ...closure,
      command: { ...closure.command },
      closureConfirmation,
    };
    if (change === "session") {
      const changedSession = fixtureIdentity({ sessionId: id(42) });
      mocks.session.mockImplementation(() => changedSession);
    }
    if (change === "grant") {
      memberRows = [
        { ...membership, updated_at: "2026-12-01T01:02:03.123457Z" },
      ];
    }
    if (change === "evidence") {
      body.command.evidence = {
        ...body.command.evidence,
        document_version_id: id(41),
      };
    }
    if (change === "obligation") {
      mocks.obligation.mockReturnValue({ ...obligationRow, revision: 4 });
    }
    if (change === "expiry") {
      vi.spyOn(performance, "now").mockReturnValue(performance.now() + 60_001);
    }

    const response = await submit({ body: JSON.stringify(body) });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: "forbidden" });
    expect(creates).toHaveLength(0);
    expect(observed).toHaveLength(0);
  },
);

it("requires confirmation only for a closure", async () => {
  const missing = await submit({ body: JSON.stringify(closure) });
  expect(missing.status).toBe(403);
  const extra = await submit({
    body: JSON.stringify({ ...input, closureConfirmation: id(42) }),
  });
  expect(extra.status).toBe(400);
  expect(creates).toHaveLength(0);
  expect(observed).toHaveLength(0);
});

it.each([true, false])(
  "checks the original proposer's receipt before release (committed: %s)",
  async (committed) => {
    expectedTask = "compliance_close";
    readStatus = "running";
    const closureConfirmation = await confirmClosure();
    const body = JSON.stringify({ ...closure, closureConfirmation });
    const proposedAt = new Date(Date.now() - 60_000).toISOString();
    const expiresAt = new Date(
      Date.parse(proposedAt) + 86_400_000,
    ).toISOString();
    const pending = {
      type: "final",
      result: {
        kind: "pending_action",
        effect: "close_obligation",
        actionId: action,
        obligationId: obligation,
        obligationRevision: 3,
        evidence: {
          document_id: document,
          document_version_id: version,
        },
        proposedAt,
        expiresAt,
      },
    } satisfies AgentWireEvent;
    if (committed) {
      proposal = Response.json([
        {
          action_id: action,
          effect: "close_obligation",
          obligation_id: obligation,
          obligation_revision: 3,
          evidence_document_id: document,
          evidence_document_version_id: version,
          proposed_at: proposedAt,
          expires_at: expiresAt,
        },
      ]);
    }
    reply = (request, response) => {
      streamHeaders(response);
      response.write(frame(request, 0, accepted));
      response.end(frame(request, 1, pending));
    };
    expect(await browserEvents(await submit({ body }))).toEqual([
      accepted,
      committed ? pending : denied,
    ]);
    expect(proposalReads).toBe(1);
    expect(reads).toBe(committed ? 2 : 1);
    const headers = observed[0].headers;
    expect(headers["x-opencharter-agent-selection"]).toBeUndefined();
    expect(observed[0].request.command).toEqual(closure.command);

    const replay = await submit({ body });
    expect(replay.status).toBe(403);
    expect(creates).toHaveLength(2);
    expect(observed).toHaveLength(1);
  },
);

it.each(["tenant", "sequence", "trailing", "utf8", "size", "truncated"])(
  "fails a malformed worker stream (%s) after progress",
  async (invalid) => {
    reply = (request, response) => {
      streamHeaders(response);
      response.write(frame(request, 0, accepted));
      if (invalid === "tenant") {
        const binding = request.binding;
        const run = { ...binding.run, companyId: otherTenant };
        const foreign = { ...request, binding: { ...binding, run } };
        response.end(frame(foreign, 1, result));
      } else if (invalid === "sequence") {
        response.end(frame(request, 2, result));
      } else if (invalid === "trailing") {
        response.write(frame(request, 1, result));
        response.end("extra");
      } else if (invalid === "utf8") {
        response.end(Buffer.from([255, 10]));
      } else if (invalid === "size") {
        response.end(Buffer.alloc(agentWireLimits.frameBytes + 1, 32));
      } else {
        response.end();
      }
    };
    const response = await submit();
    await expect(browserEvents(response)).rejects.toMatchObject({
      code: "invalid_stream",
    });
    expect(mocks.obligation).toHaveBeenCalledTimes(1);
    expect(reads).toBe(1);
  },
);

it.each([
  ["a worker denial", 403, { "Content-Type": "text/plain" }, 403],
  ["a worker redirect", 307, { Location: "/destination" }, 503],
  ["an upstream failure", 503, {}, 503],
  ["the wrong media type", 200, { "Content-Type": "text/html" }, 503],
  ["a compressed result", 200, { "Content-Encoding": "gzip" }, 503],
  ["an oversized response length", 200, { "Content-Length": "262145" }, 503],
] as const)("redacts %s", async (_name, upstream, headers, status) => {
  reply = (_request, response) => {
    response.writeHead(upstream, {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-store",
      ...headers,
    });
    response.end("fictional private diagnostics");
  };
  const response = await submit();
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({
    code: status === 403 ? "forbidden" : "unavailable",
  });
  expect(observed).toHaveLength(1);
});

it("cancels a blocked request upload on the route deadline", async () => {
  const stop = new AbortController();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
    ms === 60_000 ? stop.signal : timeout(ms),
  );
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({ cancel });
  const response = submit({ body });
  stop.abort();
  expect((await response).status).toBe(504);
  expect(cancel).toHaveBeenCalledOnce();
  expect(observed).toHaveLength(0);
});

it.each(["request", "response", "deadline"])(
  "aborts the upstream on %s cancellation while waiting for EOF",
  async (source) => {
    const requestStop = new AbortController();
    const deadlineStop = new AbortController();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
      ms === 60_000 ? deadlineStop.signal : timeout(ms),
    );
    const closed = new Promise<void>((resolve) => {
      reply = (request, response) => {
        response.once("close", resolve);
        streamHeaders(response);
        response.write(frame(request, 0, accepted));
        response.write(frame(request, 1, result));
      };
    });
    const response = await submit({ signal: requestStop.signal });
    const reader = response.body!.getReader();
    expect((await reader.read()).done).toBe(false);
    const final = reader.read();
    if (source === "response") {
      await reader.cancel();
      await expect(final).resolves.toEqual({ done: true, value: undefined });
    } else {
      (source === "request" ? requestStop : deadlineStop).abort();
      await expect(final).rejects.toMatchObject({ code: "cancelled" });
    }
    await closed;
    await expectUnavailable(
      response.headers.get(assistantResultReferenceHeader),
    );
    expect(mocks.obligation).toHaveBeenCalledTimes(1);
    expect(reads).toBe(1);
  },
);

const locator = {
  kind: "obligation",
  obligationId: obligation,
  revision: 3,
} as const;

function sourceRequest(
  reference: string | null,
  target: { revision: number } = locator,
  options: { body?: string; headers?: HeadersInit; signal?: AbortSignal } = {},
) {
  const headers = new Headers({
    Host: "app.example",
    Origin: app,
    "Content-Type": "application/json",
    "Sec-Fetch-Site": "same-origin",
  });
  new Headers(options.headers).forEach((value, key) => headers.set(key, value));
  return new Request(app + "/api/agent/source", {
    method: "POST",
    headers,
    body: options.body ?? JSON.stringify({ reference, locator: target }),
    signal: options.signal,
  });
}

async function releasedReference() {
  const response = await submit();
  expect(await browserEvents(response)).toEqual([accepted, result]);
  return response.headers.get(assistantResultReferenceHeader);
}

async function expectUnavailable(reference: string | null) {
  const response = await readSource(sourceRequest(reference));
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ code: "unavailable" });
}

it("opens the exact released source from a separately loaded route module", async () => {
  const broker = await submit();
  const reference = broker.headers.get(assistantResultReferenceHeader);
  expect(reference).toMatch(/^[A-Za-z0-9_-]{43}$/u);
  await expectUnavailable(reference);
  expect(await browserEvents(broker)).toEqual([accepted, result]);

  vi.resetModules();
  const source = await import("./source/route.ts");
  const response = await source.POST(
    sourceRequest(reference, locator, {
      headers: { Authorization: "Bearer ignored-browser-value" },
    }),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await response.json()).toEqual({
    ...locator,
    title,
    dueOn: obligationRow.due_on,
    status: "open",
    ruleReference: obligationRow.rule_reference,
  });
  expect(creates).toHaveLength(2);
  expect(observed).toHaveLength(1);
  expect(reads).toBe(4);
});

it.each(["actor", "company", "bearer", "grant", "revocation"] as const)(
  "withholds a released source after a %s change",
  async (change) => {
    const reference = await releasedReference();
    const current = mocks.session.getMockImplementation()!();
    if (change === "actor") {
      mocks.session.mockReturnValue({
        ...current,
        verified: { user: { id: otherTenant } },
      });
    } else if (change === "company") {
      mocks.session.mockReturnValue({ ...current, companyId: otherTenant });
    } else if (change === "bearer") {
      const rotated = fixtureIdentity({ sessionId: otherTenant });
      mocks.session.mockReturnValue(rotated);
    } else if (change === "grant") {
      memberRows = [
        { ...membership, updated_at: "2026-12-02T01:02:03.123456Z" },
      ];
    } else {
      sessionRevoked = true;
    }
    await expectUnavailable(reference);
    expect(mocks.obligation).toHaveBeenCalledTimes(2);
  },
);

it("rejects unrelated references, unknown fields and cross-origin source requests", async () => {
  await expectUnavailable(createAssistantResultReference());
  const reference = await releasedReference();
  for (const body of [
    JSON.stringify({ reference: "invalid", locator }),
    JSON.stringify({ reference, locator: { ...locator, companyId: company } }),
    JSON.stringify({ reference, locator, request: observed[0].request }),
    '{"reference":"a","reference":"b","locator":{}}',
  ]) {
    expect(
      (await readSource(sourceRequest(reference, locator, { body }))).status,
    ).toBe(400);
  }
  const foreign = sourceRequest(reference, locator, {
    headers: { Origin: "https://foreign.example" },
  });
  expect((await readSource(foreign)).status).toBe(403);
  expect(
    (
      await readSource(
        sourceRequest(reference, locator, { body: "x".repeat(2049) }),
      )
    ).status,
  ).toBe(413);
  expect(mocks.obligation).toHaveBeenCalledTimes(2);
});

it("keeps two released results bound to their own locators", async () => {
  const first = await releasedReference();
  observed = [];
  const [firstRow] = result.result.obligations;
  const next = { ...firstRow, revision: 4 };
  mocks.obligation.mockReturnValue({
    ...obligationRow,
    revision: next.revision,
  });
  reply = (request, response) => {
    streamHeaders(response);
    response.write(frame(request, 0, accepted));
    response.end(
      frame(request, 1, {
        type: "final",
        result: { kind: "obligations_answer", obligations: [next] },
      }),
    );
  };
  const response = await submit({
    body: JSON.stringify({
      ...input,
      complianceSelection: { ...input.complianceSelection, revision: 4 },
    }),
  });
  expect(await browserEvents(response)).toEqual([
    accepted,
    {
      type: "final",
      result: { kind: "obligations_answer", obligations: [next] },
    },
  ]);
  const second = response.headers.get(assistantResultReferenceHeader);
  const nextLocator = { ...locator, revision: 4 };
  expect(second).not.toBe(first);
  const replay = await readSource(sourceRequest(first, nextLocator));
  expect(replay.status).toBe(404);
  await expectUnavailable(second);
  const current = await readSource(sourceRequest(second, nextLocator));
  expect(current.status).toBe(200);
});

it("denies an expired or evicted reference", async () => {
  const reference = await releasedReference();
  const then = performance.now() + 120_000;
  const clock = vi.spyOn(performance, "now").mockReturnValue(then);
  await expectUnavailable(reference);
  clock.mockRestore();

  observed = [];
  const second = await releasedReference();
  const [{ request }] = observed;
  const { bearer } = mocks.session.getMockImplementation()!();
  for (let index = 0; index < 64; index++) {
    rememberAssistantRelease(
      createAssistantResultReference(),
      request,
      result.result,
      bearer,
    );
  }
  await expectUnavailable(second);
});

it("drops a source when the request is cancelled during the lookup", async () => {
  const reference = await releasedReference();
  const controller = new AbortController();
  mocks.obligation.mockImplementation(() => {
    controller.abort();
    return obligationRow;
  });
  const response = await readSource(
    sourceRequest(reference, locator, { signal: controller.signal }),
  );
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ code: "unavailable" });
});
