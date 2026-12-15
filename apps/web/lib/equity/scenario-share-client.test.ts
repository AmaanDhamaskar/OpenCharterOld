import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEquityLedgerSession } from "../auth/session";
import {
  readScenarioShare,
  recordScenarioShare,
  recoverScenarioShare,
  reviewScenarioShare,
} from "./scenario-share-client";

const { getUser, getEquityWorkerSession } = vi.hoisted(() => ({
  getUser: vi.fn(),
  getEquityWorkerSession: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../auth/config", () => ({
  supabaseConfig: () => ({ url: "https://synthetic.example", key: "fake-key" }),
}));
vi.mock("../auth/session", () => ({
  getEquityLedgerSession: vi.fn(),
  getEquityWorkerSession,
}));
vi.mock("../auth/supabase", () => ({
  createSessionClient: async () => ({ auth: { getUser } }),
}));

function id(value: number) {
  return "10000000-0000-4000-8000-" + String(value).padStart(12, "0");
}

const updated = "2020-12-01T12:00:00.123456+00:00";
const owner = {
  companyId: id(1),
  userId: id(2),
  membershipId: id(3),
  membershipUpdatedAt: updated,
};
const admin = { ...owner, userId: id(4), membershipId: id(5) };
const scope = {
  company_id: owner.companyId,
  id: id(6),
  scenario_id: id(7),
  owner_id: owner.userId,
  owner_membership_id: owner.membershipId,
  owner_membership_updated_at: updated,
  engine_version: "fictional.v1",
  ledger_revision: "9007199254740993",
  recipient_id: id(8),
  recipient_membership_id: id(9),
  recipient_membership_updated_at: "2020-12-01T12:00:00.654321+00:00",
  expires_at: "2099-12-01T12:00:00.000001+00:00",
};
const stored = { ...scope, created_at: "2020-12-01T12:10:00.123456+00:00" };
const request = { actor: owner, confirmation: { action: "request", scope } };
const approve = {
  actor: admin,
  confirmation: { action: "approve", scope: stored },
};
const revoke = {
  actor: owner,
  confirmation: { action: "revoke", scope: stored },
};
const selection = { actor: admin, requestId: scope.id };
const pending = {
  request: stored,
  approval: null,
  revocation: null,
  eligible_to_open: false,
};

function decision(actor: typeof owner) {
  return {
    actor_id: actor.userId,
    membership_id: actor.membershipId,
    membership_updated_at: updated,
    decided_at: "2020-12-01T12:15:00.654321+00:00",
  };
}

const approved = {
  ...pending,
  approval: decision(admin),
  eligible_to_open: true,
};

const revoked = { ...pending, revocation: decision(owner) };

const auth = vi.mocked(getEquityLedgerSession);
const fetchMock = vi.fn<typeof fetch>();
const beforeMembershipResponse = vi.fn<() => void>();
const beforeBearerVerification = vi.fn<() => void>();
const beforeWorkspaceVerification = vi.fn<() => void>();
const beforeWorkspaceGrantRead = vi.fn<() => void>();
const workspaceGrantRead = "read_equity_workspace_grant";
let actor: typeof owner;
let grant: {
  company_id: string;
  user_id: string;
  id: string;
  updated_at: string;
  role: string;
  workspace_scopes: string[];
};
let rpc: (operation: string) => Response | Promise<Response>;
let bearer: string;
let companyId: string;
let receipt: typeof pending | typeof approved | typeof revoked;

function sessionAs(current: typeof owner, role = "member") {
  actor = current;
  companyId = current.companyId;
  bearer = "Bearer fictional-" + role;
  grant = {
    company_id: current.companyId,
    user_id: current.userId,
    id: current.membershipId,
    updated_at: current.membershipUpdatedAt,
    role,
    workspace_scopes: role === "admin" ? [] : ["equity"],
  };
}

function json(value: unknown, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function defaultRpc(operation: string) {
  switch (operation) {
    case "request_scenario_share":
    case "review_scenario_share":
      return json(stored);
    case "approve_scenario_share":
      receipt = approved;
      return json(scope.id);
    case "revoke_scenario_share":
      return new Response(null, { status: 204 });
    case "read_scenario_share_receipt":
      return json(receipt);
    default:
      throw new Error("Unexpected synthetic operation");
  }
}

function rpcCalls() {
  return fetchMock.mock.calls.flatMap(([url, init]) => {
    const operation = String(url).split("/rpc/")[1];
    return operation ? [{ operation, init }] : [];
  });
}

function calls() {
  return rpcCalls().filter(({ operation }) => operation !== workspaceGrantRead);
}

function operations() {
  return calls().map(({ operation }) => operation);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  sessionAs(owner);
  receipt = pending;
  rpc = defaultRpc;
  // Stable expiry across repeated verification within one operation.
  const expiry = Date.now() + 60_000;
  auth.mockImplementation(async () => ({
    status: "authorized",
    companyId,
    userId: actor.userId,
    bearer,
    expiry,
  }));
  getUser.mockImplementation(async () => {
    beforeBearerVerification();
    return {
      data: { user: { id: actor.userId, is_anonymous: false } },
      error: null,
    };
  });
  getEquityWorkerSession.mockImplementation(async () => {
    beforeWorkspaceVerification();
    return {
      status: "authorized",
      companyId,
      verified: { user: { id: actor.userId } },
      bearer,
      expiry,
    };
  });
  fetchMock.mockImplementation(async (url) => {
    const endpoint = new URL(String(url));
    if (endpoint.pathname === "/rest/v1/memberships") {
      expect(endpoint.searchParams.get("user_id")).toBe("eq." + actor.userId);
      expect(endpoint.searchParams.get("company_id")).toBe("eq." + companyId);
      const response = json([grant], {
        "Content-Range": "0-0/1",
        "Preference-Applied": "timezone=UTC, count=exact",
      });
      beforeMembershipResponse();
      return response;
    }
    const operation = endpoint.pathname.split("/").at(-1) ?? "";
    if (operation === workspaceGrantRead) {
      beforeWorkspaceGrantRead();
      return actor.companyId === companyId
        ? json(grant)
        : new Response(null, { status: 403 });
    }
    return rpc(operation);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("scenario share management", () => {
  it("binds an owner request and verifies the entire committed acknowledgement", async () => {
    await expect(recordScenarioShare(request)).resolves.toEqual({
      status: "verified",
      receipt: pending,
    });
    const [beforeWrite, write, verification, beforeRelease] = rpcCalls();
    expect(rpcCalls().map(({ operation }) => operation)).toEqual([
      workspaceGrantRead,
      "request_scenario_share",
      "read_scenario_share_receipt",
      workspaceGrantRead,
    ]);
    for (const { init } of [beforeWrite, beforeRelease]) {
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({
        p_company_id: owner.companyId,
        p_actor_id: owner.userId,
        p_membership_id: owner.membershipId,
        p_membership_updated_at: updated,
      });
    }
    expect(JSON.parse(String(write.init?.body))).toEqual({
      p_company_id: owner.companyId,
      p_membership_id: owner.membershipId,
      p_membership_updated_at: updated,
      p_request_id: scope.id,
      p_scenario_id: scope.scenario_id,
      p_engine_version: scope.engine_version,
      p_ledger_revision: scope.ledger_revision,
      p_recipient_id: scope.recipient_id,
      p_recipient_membership_id: scope.recipient_membership_id,
      p_recipient_membership_updated_at: scope.recipient_membership_updated_at,
      p_expires_at: scope.expires_at,
    });
    for (const { init } of [beforeWrite, write, verification, beforeRelease]) {
      expect(init).toMatchObject({ redirect: "error", cache: "no-store" });
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe(bearer);
      expect(headers.get("prefer")).toBe("handling=strict");
    }
  });

  it("reviews as an admin and re-reads the complete review before approval", async () => {
    sessionAs(admin, "admin");
    await expect(reviewScenarioShare(selection)).resolves.toEqual(stored);
    expect(operations()).toEqual(["review_scenario_share"]);
    fetchMock.mockClear();
    await expect(recordScenarioShare(approve)).resolves.toEqual({
      status: "verified",
      receipt: approved,
    });
    expect(operations()).toEqual([
      "read_scenario_share_receipt",
      "review_scenario_share",
      "approve_scenario_share",
      "read_scenario_share_receipt",
    ]);
    expect(JSON.parse(String(calls()[2].init?.body))).toEqual({
      p_company_id: admin.companyId,
      p_membership_id: admin.membershipId,
      p_membership_updated_at: updated,
      p_request_id: scope.id,
      p_review: stored,
    });
  });

  it("revokes an expired pending request and verifies the independent decision", async () => {
    const expired = { ...stored, expires_at: "2020-12-01T13:00:00+00:00" };
    receipt = { ...pending, request: expired };
    const revoked = { ...receipt, revocation: decision(owner) };
    rpc = (operation) => {
      if (operation === "revoke_scenario_share") {
        rpc = (operation) =>
          operation === "read_scenario_share_receipt"
            ? json(revoked)
            : defaultRpc(operation);
      }
      return defaultRpc(operation);
    };
    await expect(
      recordScenarioShare({
        ...revoke,
        confirmation: { action: "revoke", scope: expired },
      }),
    ).resolves.toEqual({ status: "verified", receipt: revoked });
    expect(operations()).toEqual([
      "read_scenario_share_receipt",
      "revoke_scenario_share",
      "read_scenario_share_receipt",
    ]);
  });

  it.each([
    { scenario_id: id(10) },
    { owner_membership_updated_at: "2020-12-01T12:00:00.123457+00:00" },
    { recipient_id: id(11) },
    { recipient_membership_id: id(12) },
    { recipient_membership_updated_at: "2020-12-01T12:00:00.654322+00:00" },
    { ledger_revision: "9007199254740992" },
    { engine_version: "fictional.v2" },
    { expires_at: "2099-12-01T12:00:00.000002+00:00" },
    { created_at: "2020-12-01T12:10:00.123457+00:00" },
  ])("rejects substituted admin review fields (%j)", async (change) => {
    sessionAs(admin, "admin");
    rpc = (operation) =>
      operation === "review_scenario_share"
        ? json({ ...stored, ...change })
        : defaultRpc(operation);
    await expect(recordScenarioShare(approve)).rejects.toMatchObject({
      code: "changed",
    });
    expect(operations()).toEqual([
      "read_scenario_share_receipt",
      "review_scenario_share",
    ]);
  });

  it("rejects revocation against a different immutable request", async () => {
    receipt = { ...pending, request: { ...stored, scenario_id: id(10) } };
    await expect(recordScenarioShare(revoke)).rejects.toMatchObject({
      code: "changed",
    });
    expect(operations()).toEqual(["read_scenario_share_receipt"]);
  });

  it.each(["company", "user", "grant", "version", "role"])(
    "rejects a mismatched current %s before review",
    async (field) => {
      sessionAs(admin, field === "role" ? "member" : "admin");
      if (field === "company") companyId = id(10);
      if (field === "user") actor = owner;
      if (field === "grant") grant.id = id(10);
      if (field === "version") grant.updated_at = "2020-12-01T12:00:00.123457Z";
      await expect(reviewScenarioShare(selection)).rejects.toMatchObject({
        code: "forbidden",
      });
      expect(operations()).toEqual([]);
    },
  );

  it.each([
    { ledger_revision: 1 },
    { ledger_revision: "9223372036854775808" },
    { expires_at: "infinity" },
    { company_id: id(10) },
    { owner_id: id(10) },
    { owner_membership_id: id(10) },
    { recipient_id: owner.userId },
    { debug: "synthetic" },
  ])("rejects malformed or unbound request scope (%j)", async (change) => {
    await expect(
      recordScenarioShare({
        actor: owner,
        confirmation: { action: "request", scope: { ...scope, ...change } },
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["bearer", "workspace", "grant"])(
    "blocks approval when the %s changes during review",
    async (change) => {
      sessionAs(admin, "admin");
      rpc = (operation) => {
        if (operation === "review_scenario_share") {
          if (change === "bearer") bearer += "-rotated";
          if (change === "workspace") companyId = id(10);
          if (change === "grant") grant.id = id(10);
        }
        return defaultRpc(operation);
      };
      await expect(recordScenarioShare(approve)).rejects.toBeInstanceOf(Error);
      expect(operations()).toEqual([
        "read_scenario_share_receipt",
        "review_scenario_share",
      ]);
    },
  );

  describe.each([
    {
      change: "workspace",
      code: "forbidden",
      updateSession: () => {
        companyId = id(10);
      },
    },
    {
      change: "bearer",
      code: "unauthenticated",
      updateSession: () => {
        bearer += "-rotated";
      },
    },
  ])("grant read followed by a new $change", ({ code, updateSession }) => {
    it("blocks mutation dispatch", async () => {
      beforeMembershipResponse
        .mockImplementationOnce(() => {})
        .mockImplementationOnce(updateSession);

      await expect(recordScenarioShare(request)).rejects.toMatchObject({
        code,
      });
      expect(operations()).toEqual([]);
    });

    it("blocks release of an admin review", async () => {
      sessionAs(admin, "admin");
      beforeMembershipResponse
        .mockImplementationOnce(() => {})
        .mockImplementationOnce(updateSession);

      await expect(reviewScenarioShare(selection)).rejects.toMatchObject({
        code,
      });
      expect(operations()).toEqual(["review_scenario_share"]);
    });

    it("blocks release of a verified outcome after dispatch", async () => {
      rpc = (operation) => {
        if (operation === "read_scenario_share_receipt")
          beforeMembershipResponse.mockImplementationOnce(updateSession);
        return defaultRpc(operation);
      };

      await expect(recordScenarioShare(request)).resolves.toEqual({
        status: "unknown",
      });
      expect(operations()).toEqual([
        "request_scenario_share",
        "read_scenario_share_receipt",
      ]);
    });
  });

  it("blocks dispatch when a lower company becomes default during the final grant lookup", async () => {
    const originalGrant = { ...grant };
    beforeWorkspaceGrantRead.mockImplementationOnce(() => {
      companyId = id(0);
    });

    await expect(recordScenarioShare(request)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(grant).toEqual(originalGrant);
    expect(rpcCalls().map(({ operation }) => operation)).toEqual([
      workspaceGrantRead,
    ]);
  });

  it("withholds admin review when a lower company becomes default during the final grant lookup", async () => {
    sessionAs(admin, "admin");
    const originalGrant = { ...grant };
    beforeWorkspaceGrantRead.mockImplementationOnce(() => {
      companyId = id(0);
    });

    await expect(reviewScenarioShare(selection)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(grant).toEqual(originalGrant);
    expect(rpcCalls().map(({ operation }) => operation)).toEqual([
      "review_scenario_share",
      workspaceGrantRead,
    ]);
  });

  it.each([
    { company_id: id(10) },
    { user_id: id(10) },
    { id: id(10) },
    { updated_at: "2020-12-01T12:00:00.123457Z" },
  ])("rejects a substituted terminal workspace grant (%j)", async (change) => {
    sessionAs(admin, "admin");
    beforeWorkspaceGrantRead.mockImplementationOnce(() => {
      Object.assign(grant, change);
    });

    await expect(reviewScenarioShare(selection)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(operations()).toEqual(["review_scenario_share"]);
  });

  it("accepts an equivalent UTC spelling of the terminal workspace grant", async () => {
    sessionAs(admin, "admin");
    beforeWorkspaceGrantRead.mockImplementationOnce(() => {
      grant.updated_at = "2020-12-01T12:00:00.123456Z";
    });

    await expect(reviewScenarioShare(selection)).resolves.toEqual(stored);
  });

  it("withholds admin review after a late demotion", async () => {
    sessionAs(admin, "admin");
    beforeBearerVerification
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        grant.role = "member";
        grant.workspace_scopes = ["equity"];
      });

    await expect(reviewScenarioShare(selection)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(operations()).toEqual(["review_scenario_share"]);
  });

  it("blocks approval after a late grant replacement", async () => {
    sessionAs(admin, "admin");
    beforeWorkspaceVerification.mockImplementationOnce(() => {
      grant.id = id(10);
    });

    await expect(recordScenarioShare(approve)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(operations()).toEqual([
      "read_scenario_share_receipt",
      "review_scenario_share",
    ]);
  });

  it("withholds another owner's receipt after a late demotion", async () => {
    sessionAs(admin, "admin");
    beforeWorkspaceVerification.mockImplementationOnce(() => {
      grant.role = "member";
      grant.workspace_scopes = ["equity"];
    });

    await expect(readScenarioShare(selection)).rejects.toMatchObject({
      code: "changed",
    });
    expect(operations()).toEqual(["read_scenario_share_receipt"]);
  });

  it.each(["expired", "revoked", "approved"])(
    "does not dispatch approval for an %s request",
    async (state) => {
      sessionAs(admin, "admin");
      const target =
        state === "expired"
          ? { ...stored, expires_at: "2020-12-01T13:00:00+00:00" }
          : stored;
      const prior = {
        ...pending,
        request: target,
        approval: state === "approved" ? decision(admin) : null,
        revocation: state === "revoked" ? decision(owner) : null,
      };
      rpc = (operation) =>
        json(operation === "read_scenario_share_receipt" ? prior : target);
      await expect(
        recordScenarioShare({
          ...approve,
          confirmation: { action: "approve", scope: target },
        }),
      ).rejects.toMatchObject({ code: "changed" });
      expect(operations()).not.toContain("approve_scenario_share");
    },
  );

  const failedResponses = [
    ["rollback", () => json(stored, { "Preference-Applied": "tx=rollback" })],
    [
      "duplicate key",
      () =>
        new Response('{"id":1,"id":2}', {
          headers: { "Content-Type": "application/json" },
        }),
    ],
    [
      "lost response",
      () => Promise.reject(new Error("synthetic transport failure")),
    ],
    ["failed audit", () => new Response(null, { status: 500 })],
    ["wrong acknowledgement", () => json({ ...stored, id: id(12) })],
  ] as const;

  it.each(failedResponses)(
    "does not retry a request after %s",
    async (_, response) => {
      rpc = response;
      await expect(recordScenarioShare(request)).resolves.toEqual({
        status: "unknown",
      });
      expect(operations()).toEqual(["request_scenario_share"]);
    },
  );

  it.each(["audit failure", "workspace change", "changed creation time"])(
    "leaves the outcome unknown after post-write %s",
    async (failure) => {
      rpc = (operation) => {
        if (operation !== "read_scenario_share_receipt")
          return defaultRpc(operation);
        if (failure === "audit failure")
          return new Response(null, { status: 500 });
        if (failure === "workspace change") companyId = id(10);
        const storedRequest =
          failure === "changed creation time"
            ? { ...stored, created_at: "2020-12-01T12:11:00+00:00" }
            : stored;
        return json({ ...pending, request: storedRequest });
      };
      await expect(recordScenarioShare(request)).resolves.toEqual({
        status: "unknown",
      });
      expect(operations()).toEqual([
        "request_scenario_share",
        "read_scenario_share_receipt",
      ]);
    },
  );

  it.each([
    {
      action: "request",
      attempt: request,
      mutation: "request_scenario_share",
      priorReads: [],
      committed: {
        ...pending,
        request: { ...stored, expires_at: "2099-12-01T12:00:00.000001Z" },
      },
    },
    {
      action: "revocation",
      attempt: revoke,
      mutation: "revoke_scenario_share",
      priorReads: ["read_scenario_share_receipt"],
      committed: revoked,
    },
  ])(
    "recovers a committed $action after losing the response",
    async ({ attempt, mutation, priorReads, committed }) => {
      rpc = (operation) => {
        if (operation !== mutation) return defaultRpc(operation);
        receipt = committed;
        return Promise.reject(new Error("synthetic transport failure"));
      };

      await expect(recordScenarioShare(attempt)).resolves.toEqual({
        status: "unknown",
      });
      expect(operations()).toEqual([...priorReads, mutation]);

      fetchMock.mockClear();
      await expect(
        recoverScenarioShare({ actor: owner, attempt }),
      ).resolves.toEqual({ status: "verified", receipt: committed });
      expect(operations()).toEqual(["read_scenario_share_receipt"]);
    },
  );

  it.each([
    { description: "an absent request receipt", attempt: request, data: null },
    {
      description: "a substituted request receipt",
      attempt: request,
      data: {
        ...pending,
        request: {
          ...stored,
          recipient_membership_updated_at: "2020-12-01T12:00:00.654322Z",
        },
      },
    },
    {
      description: "an absent revocation receipt",
      attempt: revoke,
      data: null,
    },
    {
      description: "a receipt with no revocation",
      attempt: revoke,
      data: pending,
    },
    {
      description: "a substituted revocation",
      attempt: revoke,
      data: {
        ...revoked,
        revocation: {
          ...revoked.revocation,
          membership_updated_at: "2020-12-01T12:00:00.123457Z",
        },
      },
    },
  ])(
    "leaves $description unknown during recovery",
    async ({ attempt, data }) => {
      rpc = () => json(data);
      await expect(
        recoverScenarioShare({ actor: owner, attempt }),
      ).resolves.toEqual({ status: "unknown" });
      expect(operations()).toEqual(["read_scenario_share_receipt"]);
    },
  );

  it("recovers historical approval with current authority and no replay", async () => {
    const current = {
      ...admin,
      membershipUpdatedAt: "2020-12-01T12:00:00.123457+00:00",
    };
    sessionAs(current, "admin");
    receipt = { ...approved, eligible_to_open: false };
    await expect(
      recoverScenarioShare({ actor: current, attempt: approve }),
    ).resolves.toEqual({ status: "verified", receipt });
    expect(operations()).toEqual(["read_scenario_share_receipt"]);
  });

  it.each([
    { actor_id: id(10) },
    { membership_id: id(10) },
    { membership_updated_at: "2020-12-01T12:00:00.123457+00:00" },
  ])("leaves a substituted decision unknown (%j)", async (change) => {
    sessionAs(admin, "admin");
    receipt = { ...approved, approval: { ...decision(admin), ...change } };
    await expect(
      recoverScenarioShare({ actor: admin, attempt: approve }),
    ).resolves.toEqual({ status: "unknown" });
    expect(operations()).toEqual(["read_scenario_share_receipt"]);
  });

  it("rejects ambiguous eligibility and payloads over the response byte limit", async () => {
    sessionAs(admin, "admin");
    rpc = () => json({ ...pending, eligible_to_open: true });
    await expect(readScenarioShare(selection)).rejects.toMatchObject({
      code: "unavailable",
    });
    rpc = () => json({ ...pending, debug: "x".repeat(4096) });
    await expect(readScenarioShare(selection)).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("times out even when a transport ignores cancellation", async () => {
    vi.useFakeTimers();
    sessionAs(admin, "admin");
    rpc = () => new Promise(() => {});
    const attempt = expect(
      reviewScenarioShare(selection),
    ).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(10_000);
    await attempt;
  });

  it("supports cancellation before auth and after a mutation is dispatched", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      recordScenarioShare(request, controller.signal),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(auth).not.toHaveBeenCalled();

    const afterDispatch = new AbortController();
    rpc = () => {
      afterDispatch.abort();
      return json(stored);
    };
    await expect(
      recordScenarioShare(request, afterDispatch.signal),
    ).resolves.toEqual({ status: "unknown" });
    expect(operations()).toEqual(["request_scenario_share"]);
  });
});
