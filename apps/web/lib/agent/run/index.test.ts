import {
  agentRunRequestSchema,
  encodeAgentRequest,
  parseAgentRequest,
  type AgentWireRequest,
} from "@opencharter/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerInteractiveAgentRun } from "./index.ts";

const { getEquityWorkerSession } = vi.hoisted(() => ({
  getEquityWorkerSession: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../../auth/config.ts", () => ({
  supabaseConfig: () => ({ url: "https://supabase.example", key: "test-key" }),
}));
vi.mock("../../auth/session.ts", () => ({ getEquityWorkerSession }));
vi.mock("@opencharter/core/server/agent-verified-fetch", () => ({
  createAgentSupabaseFetch: () => (input: URL, init: RequestInit) =>
    fetch(input, { ...init, redirect: "error" }),
}));

const fixtureId = (digit: number) =>
  "00000000-0000-4000-8000-" + String(digit).padStart(12, "0");
const [company, actor, member, runId, obligation, documentId, version, other] =
  Array.from({ length: 8 }, (_, index) => fixtureId(index + 1));
const bearer = "Bearer synthetic-test-session";
const membershipTime = "2026-12-01T01:02:03.123456";
const createdAt = "2026-12-01T01:02:04.000023+00:00";
const question = {
  workspace: "compliance",
  command: { task: "compliance_obligations", question: "Which items are due?" },
} as const;

function closeSelection() {
  return {
    workspace: "compliance" as const,
    command: {
      task: "compliance_close" as const,
      obligationId: obligation,
      obligationRevision: 2,
      evidence: { document_id: documentId, document_version_id: version },
    },
  };
}

let expiry: number;

function session(overrides = {}) {
  return {
    status: "authorized",
    verified: { user: { id: actor, is_anonymous: false } },
    bearer,
    expiry,
    companyId: company,
    ...overrides,
  };
}

type Delivery = (response: Response) => Response | never;
const intact: Delivery = (response) => response;
let sendCreate: Delivery;
let sendRead: Delivery;
let sendMembership: Delivery;
let lostReplies: number;
let denyReads: boolean;
let loseBeforeCommit: boolean;
let receipt: {
  run_id: string;
  workspace_scope: string;
  task: string;
  status: string;
  created_at: string;
};
let saved: { create: string; read: string } | undefined;
let membership: {
  id: string;
  company_id: string;
  user_id: string;
  updated_at: string;
  role: string;
  workspace_scopes: string[];
};
let writes: string[];
let operations: string[];

const fakeFetch = vi.fn(async (url: URL, init: RequestInit) => {
  expect(init.headers).toMatchObject({
    Authorization: bearer,
    Prefer: "handling=strict, timezone=UTC",
  });
  expect(init.cache).toBe("no-store");
  const path = url.pathname.split("/").pop();
  operations.push(path ?? "");
  if (path === "memberships") {
    expect(init.method).toBe("GET");
    expect(url.searchParams.get("company_id")).toBe("eq." + company);
    expect(url.searchParams.get("user_id")).toBe("eq." + actor);
    expect(url.searchParams.get("limit")).toBe("2");
    return sendMembership(Response.json([membership]));
  }
  const body = String(init.body);
  expect(init.method).toBe("POST");
  const { p_request_id: requestId, ...scope } = JSON.parse(body);
  if (path === "create_agent_run") {
    writes.push(body);
    expect(scope).toEqual({
      p_company_id: company,
      p_actor_id: actor,
      p_membership_id: member,
      p_membership_updated_at: membershipTime + "Z",
      p_workspace_scope: "compliance",
      p_task: receipt.task,
    });
    expect(requestId).toMatch(/^[a-f0-9-]{36}$/u);
    if (loseBeforeCommit) return sendCreate(Response.json([receipt]));
    if (!saved) {
      saved = {
        create: body,
        read: JSON.stringify({ ...scope, p_run_id: receipt.run_id }),
      };
    }
    if (saved.create !== body) return new Response(null, { status: 403 });
    if (lostReplies > 0) {
      lostReplies--;
      throw new Error("Synthetic private diagnostic");
    }
    return sendCreate(Response.json([receipt]));
  }
  expect(path).toBe("read_agent_run");
  if (denyReads || saved?.read !== body)
    return new Response(null, { status: 403 });
  return sendRead(Response.json([receipt]));
});

beforeEach(() => {
  expiry = Date.now() + 60_000;
  getEquityWorkerSession.mockReset().mockResolvedValue(session());
  vi.stubGlobal("fetch", fakeFetch);
  fakeFetch.mockClear();
  sendCreate = intact;
  sendRead = intact;
  sendMembership = intact;
  lostReplies = 0;
  denyReads = false;
  loseBeforeCommit = false;
  saved = undefined;
  membership = {
    id: member,
    company_id: company,
    user_id: actor,
    updated_at: membershipTime + "+00:00",
    role: "finance",
    workspace_scopes: ["compliance"],
  };
  receipt = {
    run_id: runId,
    workspace_scope: "compliance",
    task: "compliance_obligations",
    status: "queued",
    created_at: createdAt,
  };
  writes = [];
  operations = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function accepted(
  selection: Pick<
    Parameters<typeof registerInteractiveAgentRun>[0],
    "workspace" | "command"
  >,
) {
  const run = agentRunRequestSchema.parse({
    kind: "interactive",
    companyId: company,
    userId: actor,
    membershipId: member,
    membershipUpdatedAt: membershipTime + "Z",
    workspace: selection.workspace,
    task: selection.command.task,
  });
  if (run.kind !== "interactive") throw new Error("Expected interactive grant");
  return {
    ...selection,
    session: {
      url: "https://supabase.example",
      key: "test-key",
      companyId: company,
      userId: actor,
      bearer,
      expiry,
    },
    run,
  };
}

function register() {
  return registerInteractiveAgentRun(
    accepted(question),
    new AbortController().signal,
  );
}

function registerClosure() {
  receipt.task = "compliance_close";
  return registerInteractiveAgentRun(
    accepted(closeSelection()),
    new AbortController().signal,
  );
}

describe("interactive registration", () => {
  it("confirms an accepted selection through the T39 codec", async () => {
    receipt.task = "compliance_close";
    const selection = closeSelection();
    const creating = registerInteractiveAgentRun(
      accepted(selection),
      new AbortController().signal,
    );
    selection.command.evidence.document_version_id = other;
    const registered = await creating;
    expect(operations).toEqual([
      "memberships",
      "create_agent_run",
      "memberships",
      "read_agent_run",
      "create_agent_run",
    ]);
    expect(writes[0]).toBe(writes[1]);
    expect(getEquityWorkerSession).toHaveBeenCalledTimes(2);
    const bytes = encodeAgentRequest(registered.request);
    expect(bytes).toBeDefined();
    expect(parseAgentRequest(bytes!)).toEqual({
      version: 1,
      binding: {
        runId,
        requestId: JSON.parse(writes[0]).p_request_id,
        run: {
          companyId: company,
          userId: actor,
          membershipId: member,
          membershipUpdatedAt: membershipTime + "Z",
          kind: "interactive",
          workspace: "compliance",
          task: "compliance_close",
        },
      },
      command: closeSelection().command,
    });
    expect(Object.isFrozen(registered.request.command)).toBe(true);
    expect(registered.getBearer()).toBe(bearer);
    expect(JSON.stringify(registered)).not.toContain(bearer);
  });

  it("retries a lost create reply byte for byte", async () => {
    lostReplies = 1;
    const registered = await register();
    expect(registered.request.binding.runId).toBe(runId);
    expect(registered.request.command).toEqual(question.command);
    expect(operations).toEqual([
      "memberships",
      "create_agent_run",
      "memberships",
      "create_agent_run",
      "memberships",
      "read_agent_run",
      "create_agent_run",
    ]);
    expect(writes).toHaveLength(3);
    expect(new Set(writes).size).toBe(1);
  });

  it("allocates a fresh request ID for each accepted command", async () => {
    const one = await register();
    saved = undefined;
    receipt.run_id = other;
    const two = await register();
    expect(two.request.binding.requestId).not.toBe(
      one.request.binding.requestId,
    );
  });

  it("bounds recovery when both replies are lost", async () => {
    lostReplies = 2;
    await expect(register()).rejects.toMatchObject({
      code: "unavailable",
      message: "unavailable",
    });
    expect(writes).toHaveLength(2);
    expect(new Set(writes).size).toBe(1);
    expect(operations).not.toContain("read_agent_run");
  });

  it("does not confirm a response from a rolled-back insert", async () => {
    loseBeforeCommit = true;
    await expect(register()).rejects.toMatchObject({ code: "forbidden" });
    expect(operations).toContain("read_agent_run");
    expect(writes).toHaveLength(1);
  });

  it("rejects a rollback preference on creation", async () => {
    sendCreate = () =>
      Response.json([receipt], {
        headers: { "preference-applied": "timezone=UTC, tx=rollback" },
      });
    await expect(register()).rejects.toMatchObject({ code: "unavailable" });
    expect(writes).toHaveLength(1);
    expect(operations).not.toContain("read_agent_run");
  });

  it.each([
    ["different run", { run_id: other }],
    ["different task", { task: "compliance_close" }],
    ["different workspace", { workspace_scope: "equity" }],
    ["different creation time", { created_at: membershipTime + "Z" }],
    ["unexpected field", { request_id: other }],
  ])("rejects a lookup receipt with %s", async (_case, mismatch) => {
    sendRead = () => Response.json([{ ...receipt, ...mismatch }]);
    await expect(register()).rejects.toMatchObject({ code: "unavailable" });
    expect(writes).toHaveLength(1);
  });

  it("rejects a state regression between lookup and exact replay", async () => {
    sendRead = () => Response.json([{ ...receipt, status: "running" }]);
    await expect(register()).rejects.toMatchObject({ code: "unavailable" });
    expect(writes).toHaveLength(2);
  });

  it("rejects a conflicting run ID on replay", async () => {
    sendCreate = (response) =>
      writes.length === 1
        ? response
        : Response.json([{ ...receipt, run_id: other }]);
    await expect(register()).rejects.toMatchObject({ code: "unavailable" });
    expect(operations).toContain("read_agent_run");
    expect(writes[0]).toBe(writes[1]);
  });

  it.each(["succeeded", "failed", "cancelled"])(
    "rejects %s runs before dispatch",
    async (status) => {
      sendRead = () => Response.json([{ ...receipt, status }]);
      await expect(register()).rejects.toMatchObject({ code: "forbidden" });
      expect(writes).toHaveLength(1);
    },
  );

  it.each([
    ["an empty receipt", "[]"],
    ["multiple receipts", JSON.stringify([{}, {}])],
    ["duplicate keys", '[{"run_id":"one","run_id":"two"}]'],
    ["an oversized receipt", " ".repeat(4097)],
  ])("denies %s without retrying", async (_case, body) => {
    sendCreate = () =>
      new Response(body, { headers: { "content-type": "application/json" } });
    await expect(register()).rejects.toMatchObject({ code: "unavailable" });
    expect(writes).toHaveLength(1);
  });

  it.each([
    ["company", { companyId: other }, "forbidden"],
    ["actor", { verified: { user: { id: other } } }, "forbidden"],
    ["session", { bearer: "Bearer second-session" }, "unauthenticated"],
    ["expiry", { expiry: 0 }, "unauthenticated"],
  ])("refuses to confirm with a changed %s", async (_case, change, code) => {
    getEquityWorkerSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(session(change));
    await expect(register()).rejects.toMatchObject({ code });
    expect(operations).toEqual(["memberships", "create_agent_run"]);
  });

  it.each([
    ["tenant", { company_id: other }],
    ["actor", { user_id: other }],
    ["workspace grant", { workspace_scopes: ["equity"] }],
  ])("rejects a membership with the wrong %s", async (_case, update) => {
    Object.assign(membership, update);
    await expect(register()).rejects.toMatchObject({ code: "forbidden" });
    expect(writes).toHaveLength(0);
  });

  it("checks for revocation before retrying a lost reply", async () => {
    lostReplies = 1;
    sendMembership = (response) =>
      writes.length === 0 ? response : Response.json([]);
    await expect(register()).rejects.toMatchObject({ code: "forbidden" });
    expect(writes).toHaveLength(1);
  });

  it("rejects authority fields in a command", async () => {
    const command = { ...question.command, runId: other };
    await expect(
      registerInteractiveAgentRun(
        accepted({ workspace: question.workspace, command }),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(writes).toHaveLength(0);
  });
});

describe("final release", () => {
  it("accepts a current paused closure or completed run", async () => {
    const grant = await registerClosure();
    receipt.status = "running";
    await expect(grant.recheck(grant.request)).resolves.toBe(true);
    receipt.status = "succeeded";
    await expect(grant.recheck(grant.request)).resolves.toBe(true);
    expect(writes).toHaveLength(2);
    expect(operations.slice(-4)).toEqual([
      "memberships",
      "read_agent_run",
      "memberships",
      "read_agent_run",
    ]);
  });

  it.each(["queued", "running", "failed", "cancelled"])(
    "denies release when a read run is %s",
    async (status) => {
      const grant = await register();
      receipt.status = status;
      await expect(grant.recheck(grant.request)).rejects.toMatchObject({
        code: "forbidden",
      });
    },
  );

  it.each([
    ["different company", { company_id: other }],
    ["new membership", { id: other }],
    [
      "new version within a millisecond",
      { updated_at: "2026-12-01T01:02:03.123457Z" },
    ],
    ["lost scope", { workspace_scopes: [] }],
  ])("denies a completed run after %s", async (_case, change) => {
    const grant = await register();
    receipt.status = "succeeded";
    Object.assign(membership, change);
    await expect(grant.recheck(grant.request)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(operations.at(-1)).toBe("memberships");
  });

  it("denies output when the database refuses authority", async () => {
    const grant = await register();
    receipt.status = "succeeded";
    denyReads = true;
    await expect(grant.recheck(grant.request)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(operations.at(-1)).toBe("read_agent_run");
  });

  const substitutions: Array<[string, (request: AgentWireRequest) => void]> = [
    ["company", (request) => (request.binding.run.companyId = other)],
    ["actor", (request) => (request.binding.run.userId = other)],
    ["request", (request) => (request.binding.requestId = other)],
    ["run", (request) => (request.binding.runId = other)],
    ["grant", (request) => (request.binding.run.membershipId = other)],
    [
      "task",
      (request) => {
        request.command = { ...question.command };
        request.binding.run = {
          ...request.binding.run,
          workspace: "compliance",
          task: "compliance_obligations",
          kind: "interactive",
        };
      },
    ],
    [
      "selected resource",
      (request) => {
        if (request.command.task === "compliance_close")
          request.command.evidence.document_version_id = other;
      },
    ],
  ];
  it.each(substitutions)("denies a substituted %s", async (_case, change) => {
    const grant = await registerClosure();
    const candidate = structuredClone(grant.request);
    change(candidate);
    await expect(grant.recheck(candidate)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(getEquityWorkerSession).toHaveBeenCalledTimes(2);
  });
});

it("blocks cancellation while a confirmation reply is arriving", async () => {
  const controller = new AbortController();
  sendRead = (response) => {
    controller.abort(new Error("Synthetic private diagnostic"));
    return response;
  };
  await expect(
    registerInteractiveAgentRun(accepted(question), controller.signal),
  ).rejects.toMatchObject({ code: "cancelled", message: "cancelled" });
  expect(writes).toHaveLength(1);
});

it("blocks release after cancellation or bearer expiry", async () => {
  const controller = new AbortController();
  const live = session();
  getEquityWorkerSession.mockResolvedValue(live);
  const grant = await registerInteractiveAgentRun(
    accepted(question),
    controller.signal,
  );
  const final = new AbortController();
  final.abort();
  await expect(
    grant.recheck(grant.request, final.signal),
  ).rejects.toMatchObject({ code: "cancelled" });
  vi.spyOn(Date, "now").mockReturnValue(live.expiry);
  expect(() => grant.getBearer()).toThrow("unauthenticated");
  await expect(grant.recheck(grant.request)).rejects.toMatchObject({
    code: "unauthenticated",
  });
});

it("times out a stalled Auth call without leaking abort details", async () => {
  const timeout = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
  getEquityWorkerSession.mockReturnValue(new Promise(() => {}));
  const pending = register();
  timeout.abort(new Error("Synthetic private diagnostic"));
  await expect(pending).rejects.toMatchObject({
    code: "timeout",
    message: "timeout",
  });
  expect(fakeFetch).not.toHaveBeenCalled();
});
