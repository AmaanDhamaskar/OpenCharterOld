import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dismissWorkspaceFinding, listWorkspaceFindings } from "./index.ts";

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

const fixtureId = (n: number) =>
  "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const companyId = fixtureId(1);
const actorId = fixtureId(2);
const membershipId = fixtureId(3);
const findingId = fixtureId(4);
const secondId = fixtureId(5);
const foreignId = fixtureId(6);
const bearer = "Bearer test-session";
const grantTime = "2026-12-01T01:02:03.123456Z";
const detectedAt = "2026-12-01T01:02:04.987654Z";
const dismissedAt = "2026-12-01T01:02:05.987654Z";
const compliance = { companyId, workspace: "compliance" };
const equity = { companyId, workspace: "equity" };
const selection = { ...compliance, findingId, version: 2, reason: "reviewed" };
const manualFinding = {
  company_id: companyId,
  workspace_scope: "compliance",
  finding_id: findingId,
  kind: "manual_deadline",
  version: 2,
  term_field: null,
  source_id: fixtureId(7),
  document_id: null,
  document_version_id: null,
  deadline: "2027-01-04",
  severity: "high",
  proposed_next_step: "Review the deadline with the designated reviewer.",
  last_detected_at: detectedAt.replace("Z", "+00:00"),
};
const secondFinding = { ...manualFinding, finding_id: secondId };
const equityFinding = {
  ...manualFinding,
  workspace_scope: "equity",
  kind: "instrument_term_mismatch",
  term_field: "valuationCap",
  source_id: fixtureId(8),
  document_id: fixtureId(9),
  document_version_id: fixtureId(10),
  deadline: null,
  proposed_next_step:
    "Ask counsel to reconcile the reviewed instrument term with the posted transaction.",
};
const receipt = {
  company_id: companyId,
  workspace_scope: "compliance",
  finding_id: findingId,
  version: 2,
  dismissed_by: actorId,
  dismissed_at: dismissedAt,
  reason: selection.reason,
};

const list = "list_workspace_findings";
const dismiss = "dismiss_workspace_finding";
const unavailable = { status: "unavailable" };
const scope = {
  p_company_id: companyId,
  p_actor_id: actorId,
  p_membership_id: membershipId,
  p_membership_updated_at: grantTime,
};
const dismissalArgs = {
  ...scope,
  p_workspace_scope: "compliance",
  p_finding_id: findingId,
  p_version: 2,
  p_reason: selection.reason,
};

let membership: Record<string, unknown>;
let expiry: number;
const rpc =
  vi.fn<(name: string, body: unknown) => Response | Promise<Response>>();
const requests = vi.fn(async (url: URL, init: RequestInit) => {
  expect(url.origin).toBe("https://supabase.example");
  expect(init.headers).toMatchObject({
    Authorization: bearer,
    apikey: "test-key",
    Prefer: "handling=strict, timezone=UTC",
  });
  expect(init.cache).toBe("no-store");
  expect(init.signal?.aborted).toBe(false);
  if (url.pathname === "/rest/v1/memberships") {
    expect(init.method).toBe("GET");
    expect(url.searchParams.get("company_id")).toBe("eq." + companyId);
    expect(url.searchParams.get("user_id")).toBe("eq." + actorId);
    expect(url.searchParams.get("limit")).toBe("2");
    return Response.json([membership]);
  }

  expect(init.method).toBe("POST");
  const name = url.pathname.split("/").at(-1) ?? "";
  expect([list, dismiss]).toContain(name);
  return rpc(name, JSON.parse(String(init.body)));
});

beforeEach(() => {
  membership = {
    company_id: companyId,
    user_id: actorId,
    id: membershipId,
    updated_at: grantTime.replace("Z", "+00:00"),
    role: "admin",
    workspace_scopes: [],
  };
  expiry = Date.now() + 60_000;
  const current = {
    status: "authorized",
    companyId,
    verified: { user: { id: actorId } },
    bearer,
    expiry,
  };
  getEquityWorkerSession.mockReset().mockResolvedValue(current);
  rpc.mockReset();
  requests.mockClear();
  vi.stubGlobal("fetch", requests);
});

afterEach(() => vi.unstubAllGlobals());

describe("workspace finding pages", () => {
  it("paginates Compliance by exclusive ID with the live grant", async () => {
    rpc.mockReturnValueOnce(Response.json([manualFinding]));
    rpc.mockReturnValueOnce(Response.json([secondFinding]));
    const first = await listWorkspaceFindings({ ...compliance, limit: 1 });
    const cursor = { ...compliance, findingId };
    expect(first).toEqual({
      status: "ok",
      findings: [{ ...manualFinding, last_detected_at: detectedAt }],
      next: cursor,
    });
    expect(rpc).toHaveBeenNthCalledWith(1, list, {
      ...scope,
      p_workspace_scope: "compliance",
      p_limit: 1,
    });

    expect(
      await listWorkspaceFindings({ ...compliance, after: cursor, limit: 50 }),
    ).toMatchObject({
      status: "ok",
      findings: [{ finding_id: secondId }],
      next: null,
    });
    expect(rpc).toHaveBeenNthCalledWith(2, list, {
      ...scope,
      p_workspace_scope: "compliance",
      p_limit: 50,
      p_after_finding_id: findingId,
    });
  });

  it.each(["counsel", "finance"])(
    "lists Equity for scoped %s and respects T89's dismissal denial",
    async (role) => {
      membership.role = role;
      membership.workspace_scopes = ["equity"];
      rpc.mockReturnValueOnce(Response.json([equityFinding]));
      rpc.mockReturnValueOnce(
        Response.json({ code: "42501" }, { status: 403 }),
      );
      expect(await listWorkspaceFindings(equity)).toEqual({
        status: "ok",
        findings: [{ ...equityFinding, last_detected_at: detectedAt }],
        next: null,
      });
      expect(rpc).toHaveBeenNthCalledWith(1, list, {
        ...scope,
        p_workspace_scope: "equity",
        p_limit: 25,
      });
      expect(
        await dismissWorkspaceFinding({ ...selection, ...equity }),
      ).toEqual(unavailable);
      expect(rpc).toHaveBeenNthCalledWith(2, dismiss, {
        ...dismissalArgs,
        p_workspace_scope: "equity",
      });
      expect(rpc).toHaveBeenCalledTimes(2);
    },
  );

  it("preserves an unavailable instrument source ID", async () => {
    const item = {
      ...equityFinding,
      kind: "instrument_evidence_unavailable",
      term_field: null,
      severity: "medium",
      document_id: null,
      document_version_id: null,
      proposed_next_step: "Verify access to the linked instrument version.",
      last_detected_at: detectedAt,
    };
    rpc.mockReturnValueOnce(Response.json([item]));
    expect(await listWorkspaceFindings(equity)).toEqual({
      status: "ok",
      findings: [item],
      next: null,
    });

    rpc.mockReturnValueOnce(
      Response.json([{ ...item, document_id: equityFinding.document_id }]),
    );
    expect(await listWorkspaceFindings(equity)).toEqual(unavailable);
  });

  it.each([
    { rows: [{ ...manualFinding, company_id: foreignId }] },
    { rows: [equityFinding] },
    { rows: [{ ...manualFinding, document_id: foreignId }] },
    { rows: [{ ...manualFinding, content: "untrusted" }] },
    { rows: [{ ...manualFinding, proposed_next_step: "untrusted" }] },
    {
      rows: [
        { ...manualFinding, last_detected_at: "2026-12-01T01:02:04.9876547Z" },
      ],
    },
    { rows: [{ ...manualFinding, version: 2_147_483_648 }] },
    { rows: [manualFinding, manualFinding] },
    { rows: [secondFinding, manualFinding] },
  ])("rejects an invalid page", async ({ rows }) => {
    rpc.mockReturnValueOnce(Response.json(rows));
    expect(await listWorkspaceFindings(compliance)).toEqual(unavailable);
  });

  it("rejects oversized pages and rows at the exclusive bound", async () => {
    rpc.mockReturnValueOnce(Response.json([manualFinding, secondFinding]));
    const page = await listWorkspaceFindings({ ...compliance, limit: 1 });
    expect(page).toEqual(unavailable);

    rpc.mockReturnValueOnce(Response.json([manualFinding]));
    expect(
      await listWorkspaceFindings({
        ...compliance,
        after: { ...compliance, findingId },
      }),
    ).toEqual(unavailable);

    rpc.mockReturnValueOnce(Response.json([]));
    expect(await listWorkspaceFindings(compliance)).toEqual({
      status: "ok",
      findings: [],
      next: null,
    });
  });

  it.each([
    { ...compliance, limit: 0 },
    { ...compliance, limit: 51 },
    { ...compliance, limit: 1.5 },
    { ...compliance, workspace: "legal" },
    { ...compliance, after: { ...equity, findingId } },
    {
      ...compliance,
      after: { ...compliance, companyId: foreignId, findingId },
    },
    { ...compliance, actorId: foreignId },
  ])("rejects invalid selectors before resolving authority", async (input) => {
    expect(await listWorkspaceFindings(input)).toEqual(unavailable);
    expect(getEquityWorkerSession).not.toHaveBeenCalled();
    expect(requests).not.toHaveBeenCalled();
  });

  it("rejects foreign identities and a missing workspace grant", async () => {
    expect(
      await listWorkspaceFindings({ ...compliance, companyId: foreignId }),
    ).toEqual(unavailable);
    expect(requests).not.toHaveBeenCalled();

    membership.user_id = foreignId;
    expect(await listWorkspaceFindings(compliance)).toEqual(unavailable);
    membership.user_id = actorId;
    membership.company_id = foreignId;
    expect(await listWorkspaceFindings(compliance)).toEqual(unavailable);
    membership.company_id = companyId;
    membership.role = "member";
    membership.workspace_scopes = ["equity"];
    expect(await listWorkspaceFindings(compliance)).toEqual(unavailable);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects duplicate keys and oversized bodies", async () => {
    const headers = { "Content-Type": "application/json" };
    rpc.mockReturnValueOnce(
      new Response('[{"finding_id":"first","finding_id":"second"}]', {
        headers,
      }),
    );
    rpc.mockReturnValueOnce(
      new Response(" ".repeat(40 * 1024 + 1), { headers }),
    );
    expect(await listWorkspaceFindings(compliance)).toEqual(unavailable);
    expect(await listWorkspaceFindings(compliance)).toEqual(unavailable);
  });
});

describe("workspace finding dismissal", () => {
  it.each([
    ["finance", "compliance", "reviewed"],
    ["member", "equity", "tracked"],
  ])("confirms %s dismissal in %s for %s", async (role, workspace, reason) => {
    membership.role = role;
    membership.workspace_scopes = [workspace];
    const committed = { ...receipt, workspace_scope: workspace, reason };
    rpc.mockReturnValueOnce(
      Response.json({
        ...committed,
        dismissed_at: dismissedAt.replace("Z", "+00:00"),
      }),
    );
    rpc.mockReturnValueOnce(Response.json(committed));

    expect(
      await dismissWorkspaceFinding({ ...selection, workspace, reason }),
    ).toEqual({ status: "dismissed", receipt: committed });
    const args = {
      ...dismissalArgs,
      p_workspace_scope: workspace,
      p_reason: reason,
    };
    expect(rpc.mock.calls).toEqual([
      [dismiss, args],
      [dismiss, args],
    ]);
    expect(getEquityWorkerSession).toHaveBeenCalledTimes(1);
  });

  it.each([
    { ...selection, membershipId: foreignId },
    { ...selection, sourceId: foreignId },
    { ...selection, version: 0 },
    { ...selection, version: "2" },
    { ...compliance, findingId, version: 2 },
    { ...selection, reason: null },
    { ...selection, reason: ["reviewed"] },
    { ...selection, reason: "free text" },
  ])("rejects untrusted dismissal fields", async (input) => {
    expect(await dismissWorkspaceFinding(input)).toEqual(unavailable);
    expect(requests).not.toHaveBeenCalled();
  });

  it.each([
    ["foreign or withdrawn finding", 404, "P0002"],
    ["privilege loss", 403, "42501"],
    ["expired session", 401, "42501"],
  ])("does not confirm after %s", async (_reason, status, code) => {
    rpc.mockReturnValueOnce(Response.json(receipt));
    rpc.mockReturnValueOnce(Response.json({ code }, { status }));
    expect(await dismissWorkspaceFinding(selection)).toEqual(unavailable);
    expect(rpc.mock.calls).toEqual([
      [dismiss, dismissalArgs],
      [dismiss, dismissalArgs],
    ]);
  });

  it("never deduces dismissal from a missing row", async () => {
    rpc.mockReturnValueOnce(Response.json({ code: "P0002" }, { status: 404 }));
    expect(
      await dismissWorkspaceFinding({ ...selection, findingId: foreignId }),
    ).toEqual(unavailable);
    expect(rpc.mock.calls).toEqual([
      [dismiss, { ...dismissalArgs, p_finding_id: foreignId }],
    ]);
  });

  it.each([
    { reply: null },
    { reply: [] },
    { reply: { ...receipt, finding_id: foreignId } },
    { reply: { ...receipt, company_id: foreignId } },
    { reply: { ...receipt, dismissed_by: foreignId } },
    { reply: { ...receipt, workspace_scope: "equity" } },
    { reply: { ...receipt, version: 3 } },
    { reply: { ...receipt, reason: "tracked" } },
    { reply: { ...receipt, reason: undefined } },
    { reply: { ...receipt, reason: "free text" } },
    { reply: { ...receipt, dismissed_at: "2026-12-01T01:02:05.987655Z" } },
    { reply: { ...receipt, explanation: "untrusted" } },
  ])("rejects a mismatched receipt", async ({ reply }) => {
    rpc.mockReturnValueOnce(Response.json(receipt));
    rpc.mockReturnValueOnce(Response.json(reply));
    expect(await dismissWorkspaceFinding(selection)).toEqual(unavailable);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("stops on a rollback reply or malformed initial receipt", async () => {
    rpc.mockReturnValueOnce(
      Response.json(receipt, {
        headers: { "Preference-Applied": "tx=rollback" },
      }),
    );
    expect(await dismissWorkspaceFinding(selection)).toEqual(unavailable);
    expect(rpc).toHaveBeenCalledTimes(1);

    rpc.mockReturnValueOnce(Response.json({ ...receipt, reason: "tracked" }));
    expect(await dismissWorkspaceFinding(selection)).toEqual(unavailable);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("replays a lost reply and confirms the recovered receipt", async () => {
    rpc.mockRejectedValueOnce(new TypeError("network closed"));
    rpc.mockReturnValueOnce(Response.json(receipt));
    rpc.mockReturnValueOnce(Response.json(receipt));
    expect(await dismissWorkspaceFinding(selection)).toEqual({
      status: "dismissed",
      receipt,
    });
    expect(rpc.mock.calls).toEqual([
      [dismiss, dismissalArgs],
      [dismiss, dismissalArgs],
      [dismiss, dismissalArgs],
    ]);
  });

  it("rejects a lost or rolled-back confirmation", async () => {
    rpc.mockReturnValueOnce(Response.json(receipt));
    rpc.mockRejectedValueOnce(new TypeError("network closed"));
    expect(await dismissWorkspaceFinding(selection)).toEqual(unavailable);

    rpc.mockReturnValueOnce(Response.json(receipt));
    rpc.mockReturnValueOnce(
      Response.json(receipt, {
        headers: { "Preference-Applied": "tx=rollback" },
      }),
    );
    expect(await dismissWorkspaceFinding(selection)).toEqual(unavailable);
    expect(rpc).toHaveBeenCalledTimes(4);
  });

  it("stops before confirmation when the bearer expires", async () => {
    const now = vi.spyOn(Date, "now");
    rpc.mockImplementationOnce(() => {
      now.mockReturnValue(expiry + 1);
      return Response.json(receipt);
    });
    try {
      expect(await dismissWorkspaceFinding(selection)).toEqual(unavailable);
      expect(rpc).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
    }
  });

  it("stops when transport ignores cancellation", async () => {
    const controller = new AbortController();
    let dispatched!: () => void;
    const started = new Promise<void>((resolve) => {
      dispatched = resolve;
    });
    let finish!: (response: Response) => void;
    rpc.mockImplementationOnce(() => {
      dispatched();
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    });

    const operation = dismissWorkspaceFinding(selection, controller.signal);
    await started;
    controller.abort();
    await expect(operation).resolves.toEqual(unavailable);
    finish(Response.json(receipt));
    await expect(
      listWorkspaceFindings(compliance, controller.signal),
    ).resolves.toEqual(unavailable);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
