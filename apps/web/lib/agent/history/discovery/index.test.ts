import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authorizeAgentHistoryRun, listAgentHistoryRuns } from "./index.ts";

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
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

const companyId = "00000000-0000-4000-8000-000000000001";
const actorId = "00000000-0000-4000-8000-000000000002";
const memberId = "00000000-0000-4000-8000-000000000003";
const runId = "00000000-0000-4000-8000-00000000000b";
const nextId = "00000000-0000-4000-8000-00000000000a";
const olderId = "00000000-0000-4000-8000-00000000000c";
const otherId = "00000000-0000-4000-8000-000000000090";
const bearer = "Bearer synthetic-history-session";
const grantVersion = "2026-12-01T01:02:03.123456Z";
const time = "2026-12-01T01:02:04.123456Z";
const olderTime = "2026-12-01T01:02:04.123455Z";
const scope = { companyId, workspace: "compliance" };
const scopedArgs = {
  p_company_id: companyId,
  p_actor_id: actorId,
  p_membership_id: memberId,
  p_membership_updated_at: grantVersion,
  p_workspace_scope: "compliance",
};
const first = {
  run_id: runId,
  workspace_scope: "compliance",
  task: "compliance_obligations",
  status: "failed",
  created_at: time.replace("Z", "+00:00"),
};
const second = { ...first, run_id: nextId, created_at: time };
const older = { ...first, run_id: olderId, created_at: olderTime };
const detail = { ...scope, runId, task: first.task };
const signal = () => new AbortController().signal;
const page = (rows: unknown, range: string) =>
  Response.json(rows, { headers: { "Content-Range": range } });

let session: ReturnType<typeof sessionFixture>;
let membership: Record<string, unknown>;
let databaseSessionLive: boolean;

function sessionFixture() {
  return {
    status: "authorized",
    companyId,
    verified: { user: { id: actorId } },
    bearer,
    expiry: Date.now() + 60_000,
  };
}

function revokeDuringFinalSessionCheck(authority: "grant" | "session") {
  getSession.mockImplementationOnce(async () => session);
  getSession.mockImplementationOnce(async () => {
    await Promise.resolve();
    if (authority === "grant") {
      membership.workspace_scopes = [];
      membership.updated_at = grantVersion.replace("456Z", "457Z");
    } else {
      databaseSessionLive = false;
    }
    return session;
  });
}

const list = vi.fn<(args: unknown) => Response | Promise<Response>>();
const lookup = vi.fn<(args: unknown) => Response | Promise<Response>>();
const readMembership = vi.fn<() => Response>();
const requests = vi.fn(async (input: URL, init: RequestInit) => {
  expect(input.origin).toBe("https://supabase.example");
  expect(init.cache).toBe("no-store");
  expect(init.redirect).toBe("error");
  expect(init.headers).toMatchObject({
    Authorization: bearer,
    apikey: "test-key",
    Prefer: "handling=strict, timezone=UTC",
  });

  if (input.pathname === "/rest/v1/memberships") {
    expect(init.method).toBe("GET");
    expect(input.searchParams.get("company_id")).toBe("eq." + companyId);
    expect(input.searchParams.get("user_id")).toBe("eq." + actorId);
    return readMembership();
  }

  expect(init.method).toBe("POST");
  const args = JSON.parse(String(init.body)) as typeof scopedArgs;
  if (
    !databaseSessionLive ||
    args.p_membership_id !== membership.id ||
    args.p_membership_updated_at !==
      String(membership.updated_at).replace("+00:00", "Z")
  ) {
    return new Response(null, { status: 403 });
  }
  if (input.pathname === "/rest/v1/rpc/list_agent_history_runs")
    return list(args);
  expect(input.pathname).toBe("/rest/v1/rpc/read_agent_run");
  return lookup(args);
});

beforeEach(() => {
  session = sessionFixture();
  databaseSessionLive = true;
  membership = {
    id: memberId,
    user_id: actorId,
    company_id: companyId,
    updated_at: grantVersion.replace("Z", "+00:00"),
    role: "finance",
    workspace_scopes: ["compliance"],
  };
  getSession.mockReset().mockImplementation(async () => session);
  readMembership
    .mockReset()
    .mockImplementation(() => Response.json([membership]));
  requests.mockClear();
  list.mockReset();
  lookup.mockReset();
  vi.stubGlobal("fetch", requests);
});

afterEach(() => vi.unstubAllGlobals());

describe("interactive history discovery", () => {
  it("paginates on descending microseconds and UUID ties under the viewer's grant", async () => {
    list
      .mockImplementationOnce(() => page([first, second], "0-1/*"))
      .mockImplementationOnce(() => page([first], "0-0/*"))
      .mockImplementationOnce(() => page([older], "0-0/1"))
      .mockImplementationOnce(() => page([first], "0-0/*"));
    const initial = await listAgentHistoryRuns(
      { ...scope, limit: 2 },
      signal(),
    );
    expect(initial).toEqual({
      runs: [{ ...first, created_at: time }, second],
      next: { runId: nextId, createdAt: time },
    });
    expect(list).toHaveBeenNthCalledWith(1, { ...scopedArgs, p_limit: 2 });

    await expect(
      listAgentHistoryRuns({ ...scope, after: initial.next }, signal()),
    ).resolves.toEqual({ runs: [older], next: null });
    expect(list).toHaveBeenNthCalledWith(2, { ...scopedArgs, p_limit: 1 });
    expect(list).toHaveBeenNthCalledWith(3, {
      ...scopedArgs,
      p_limit: 25,
      p_before_created_at: time,
      p_before_run_id: nextId,
    });
    expect(list).toHaveBeenNthCalledWith(4, { ...scopedArgs, p_limit: 1 });
    expect(getSession).toHaveBeenCalledTimes(4);
    expect(readMembership).toHaveBeenCalledTimes(2);
  });

  it.each(["*/*", "*/0"])("accepts an empty %s range", async (range) => {
    list.mockImplementation(() => page([], range));
    await expect(listAgentHistoryRuns(scope, signal())).resolves.toEqual({
      runs: [],
      next: null,
    });
  });

  it.each([
    { ...scope, limit: 0 },
    { ...scope, limit: 51 },
    { ...scope, limit: "1" },
    { ...scope, workspace: "private" },
    { ...scope, actorId },
    { ...scope, after: { runId } },
    { ...scope, after: { runId, createdAt: "2026-12-01T01:02:04.123Z" } },
  ])("rejects invalid inputs before contacting Supabase", async (input) => {
    await expect(listAgentHistoryRuns(input, signal())).rejects.toThrow(
      /^invalid_request$/u,
    );
    expect(getSession).not.toHaveBeenCalled();
    expect(requests).not.toHaveBeenCalled();
  });

  it("denies inaccessible companies, workspaces and membership actors", async () => {
    await expect(
      listAgentHistoryRuns({ ...scope, companyId: otherId }, signal()),
    ).rejects.toThrow(/^forbidden$/u);
    expect(requests).not.toHaveBeenCalled();
    await expect(
      listAgentHistoryRuns({ ...scope, workspace: "legal" }, signal()),
    ).rejects.toThrow(/^forbidden$/u);
    membership.user_id = otherId;
    await expect(listAgentHistoryRuns(scope, signal())).rejects.toThrow(
      /^forbidden$/u,
    );
    expect(list).not.toHaveBeenCalled();
  });

  it.each([
    { rows: [second, first], range: "0-1/*" },
    { rows: [first, { ...older, run_id: runId }], range: "0-1/*" },
    { rows: [first, { ...second, actor_id: otherId }], range: "0-1/*" },
    { rows: [{ ...first, task: "compliance_deadlines" }], range: "0-0/*" },
    { rows: [{ ...first, task: "equity_simulation" }], range: "0-0/*" },
    { rows: [{ ...first, workspace_scope: "equity" }], range: "0-0/*" },
    { rows: [{ ...first, status: "unknown" }], range: "0-0/*" },
    {
      rows: [{ ...first, created_at: "2026-02-30T01:02:04Z" }],
      range: "0-0/*",
    },
    {
      rows: [{ ...first, created_at: "2026-12-01T01:02:04.1234567Z" }],
      range: "0-0/*",
    },
    { rows: [first], range: "0-1/*" },
    { rows: [first], range: "1-1/*" },
    { rows: [first], range: "0-0/2" },
    { rows: [first], range: "*/*" },
    { rows: [], range: "0-0/*" },
    { rows: [first, second, older], range: "0-2/*" },
  ])(
    "rejects malformed, unordered or oversized pages",
    async ({ rows, range }) => {
      list.mockImplementation(() => page(rows, range));
      await expect(
        listAgentHistoryRuns({ ...scope, limit: 2 }, signal()),
      ).rejects.toThrow(/^unavailable$/u);
    },
  );

  it("requires a strictly older position and rejects a reused cursor ID", async () => {
    const input = { ...scope, after: { createdAt: time, runId: nextId } };
    list.mockImplementationOnce(() => page([first], "0-0/*"));
    list.mockImplementationOnce(() =>
      page([{ ...older, run_id: nextId }], "0-0/*"),
    );
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(listAgentHistoryRuns(input, signal())).rejects.toThrow(
        /^unavailable$/u,
      );
    }
  });

  it.each([
    { status: 206 },
    { headers: { "Content-Length": "16385" } },
    { headers: { "Content-Length": "1" } },
    { headers: { "Content-Encoding": "gzip" } },
    { headers: { "Preference-Applied": "tx=rollback" } },
    { headers: { "Content-Type": "application/problem+json" } },
  ] as ResponseInit[])("rejects invalid HTTP framing", async (init) => {
    list.mockImplementation(() => Response.json([first], init));
    await expect(listAgentHistoryRuns(scope, signal())).rejects.toThrow(
      /^unavailable$/u,
    );
  });

  it("bounds streamed bytes without a Content-Length", async () => {
    list.mockImplementation(
      () =>
        new Response(" ".repeat(16 * 1024) + "[]", {
          headers: { "Content-Type": "application/json" },
        }),
    );
    await expect(listAgentHistoryRuns(scope, signal())).rejects.toThrow(
      /^unavailable$/u,
    );
  });

  it("maps database denial and network errors to fixed codes", async () => {
    list.mockImplementationOnce(
      () => new Response("synthetic database diagnostic", { status: 403 }),
    );
    list.mockRejectedValueOnce(new Error("synthetic private diagnostic"));
    await expect(listAgentHistoryRuns(scope, signal())).rejects.toThrow(
      /^forbidden$/u,
    );
    await expect(listAgentHistoryRuns(scope, signal())).rejects.toThrow(
      /^unavailable$/u,
    );
  });

  it.each([
    ["bearer", "Bearer rotated-test-session", "unauthenticated"],
    ["expiry", Date.now() + 120_000, "unauthenticated"],
    ["companyId", otherId, "forbidden"],
    ["verified", { user: { id: otherId } }, "forbidden"],
  ])(
    "withholds results after the viewer's %s changes",
    async (key, value, code) => {
      list.mockImplementation(() => {
        session = { ...session, [String(key)]: value };
        return page([first], "0-0/*");
      });
      const pending = listAgentHistoryRuns(scope, signal());
      await expect(pending).rejects.toMatchObject({ code });
    },
  );

  it("withholds results if the bearer expires while waiting", async () => {
    list.mockImplementation(() => {
      vi.spyOn(Date, "now").mockReturnValue(session.expiry);
      return page([first], "0-0/*");
    });
    try {
      await expect(listAgentHistoryRuns(scope, signal())).rejects.toThrow(
        /^unauthenticated$/u,
      );
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("withholds a page when the grant version changes by one microsecond", async () => {
    list.mockImplementation(() => {
      membership.updated_at = grantVersion.replace("456Z", "457Z");
      return page([first], "0-0/*");
    });
    await expect(listAgentHistoryRuns(scope, signal())).rejects.toThrow(
      /^forbidden$/u,
    );
  });

  it.each(["grant", "session"] as const)(
    "withholds a page if the database %s is revoked during the final session check",
    async (authority) => {
      list.mockImplementationOnce(() => page([first], "0-0/*"));
      revokeDuringFinalSessionCheck(authority);
      await expect(listAgentHistoryRuns(scope, signal())).rejects.toThrow(
        /^forbidden$/u,
      );
      expect(requests.mock.lastCall?.[0].pathname).toBe(
        "/rest/v1/rpc/list_agent_history_runs",
      );
    },
  );

  it("cancels a stalled request without exposing the abort reason", async () => {
    const cancellation = new AbortController();
    const started = new Promise<void>((resolve) => {
      list.mockImplementation(() => {
        resolve();
        return new Promise<Response>(() => {});
      });
    });
    const pending = listAgentHistoryRuns(scope, cancellation.signal);
    await started;
    cancellation.abort(new Error("synthetic private reason"));
    await expect(pending).rejects.toThrow(/^cancelled$/u);
    expect(getSession).toHaveBeenCalledTimes(1);
  });
});

describe("private history detail authority", () => {
  it("binds a terminal run to the exact private viewer and rechecks it", async () => {
    lookup.mockImplementation(() => page([first], "0-0/*"));
    const authority = await authorizeAgentHistoryRun(detail, signal());
    expect(JSON.stringify(authority)).toBe("{}");
    expect(authority.getWorkerInput()).toEqual({
      bearer,
      expiresAt: session.expiry,
      selection: {
        runId,
        run: {
          kind: "interactive",
          companyId,
          userId: actorId,
          membershipId: memberId,
          membershipUpdatedAt: grantVersion,
          workspace: scope.workspace,
          task: first.task,
        },
      },
    });
    await expect(authority.recheck()).resolves.toBeUndefined();
    expect(lookup).toHaveBeenCalledTimes(4);
    expect(lookup).toHaveBeenLastCalledWith({
      ...scopedArgs,
      p_task: first.task,
      p_run_id: runId,
    });
  });

  it("rejects a task disallowed in the selected workspace", async () => {
    await expect(
      authorizeAgentHistoryRun(
        { ...detail, task: "equity_cap_table" },
        signal(),
      ),
    ).rejects.toThrow(/^forbidden$/u);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("rejects a same-workspace task mismatch and a different run ID", async () => {
    lookup.mockImplementationOnce(() =>
      page([{ ...first, task: "compliance_close" }], "0-0/*"),
    );
    lookup.mockImplementationOnce(() => page([second], "0-0/*"));
    await expect(authorizeAgentHistoryRun(detail, signal())).rejects.toThrow(
      /^unavailable$/u,
    );
    await expect(authorizeAgentHistoryRun(detail, signal())).rejects.toThrow(
      /^unavailable$/u,
    );
  });

  it("denies release after the grant is replaced during the detail lookup", async () => {
    lookup.mockImplementation(() => page([first], "0-0/*"));
    const authority = await authorizeAgentHistoryRun(detail, signal());
    lookup.mockImplementationOnce(() => {
      membership.id = otherId;
      return page([first], "0-0/*");
    });
    await expect(authority.recheck()).rejects.toThrow(/^forbidden$/u);
  });

  it.each(["grant", "session"] as const)(
    "denies detail release if the database %s is revoked during the final session check",
    async (revokedAuthority) => {
      lookup.mockImplementation(() => page([first], "0-0/*"));
      const authority = await authorizeAgentHistoryRun(detail, signal());
      revokeDuringFinalSessionCheck(revokedAuthority);
      await expect(authority.recheck()).rejects.toThrow(/^forbidden$/u);
      expect(requests.mock.lastCall?.[0].pathname).toBe(
        "/rest/v1/rpc/read_agent_run",
      );
    },
  );

  it("denies release after the session changes or the run identity differs", async () => {
    lookup
      .mockImplementationOnce(() => page([first], "0-0/*"))
      .mockImplementationOnce(() => page([first], "0-0/*"))
      .mockImplementationOnce(() =>
        page([{ ...first, created_at: olderTime }], "0-0/*"),
      );
    const authority = await authorizeAgentHistoryRun(detail, signal());
    await expect(authority.recheck()).rejects.toThrow(/^unavailable$/u);
    session = { ...session, bearer: "Bearer changed-session" };
    await expect(authority.recheck()).rejects.toThrow(/^unauthenticated$/u);
    expect(lookup).toHaveBeenCalledTimes(3);
  });

  it("observes both the recheck and the original cancellation signal", async () => {
    lookup.mockImplementation(() => page([first], "0-0/*"));
    const cancellation = new AbortController();
    const authority = await authorizeAgentHistoryRun(
      detail,
      cancellation.signal,
    );
    await expect(authority.recheck(AbortSignal.abort())).rejects.toThrow(
      /^cancelled$/u,
    );
    cancellation.abort();
    expect(() => authority.getWorkerInput()).toThrow(/^cancelled$/u);
    await expect(authority.recheck()).rejects.toThrow(/^cancelled$/u);
    expect(lookup).toHaveBeenCalledTimes(2);
  });
});
