import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decideAgentApproval,
  listAgentApprovals,
  recoverAgentApproval,
  reviewAgentApproval,
} from "./index.ts";

const { getEquityWorkerSession } = vi.hoisted(() => ({
  getEquityWorkerSession: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../../auth/config.ts", () => ({
  supabaseConfig: () => ({ url: "https://supabase.example", key: "test-key" }),
}));
vi.mock("../../auth/session.ts", () => ({ getEquityWorkerSession }));
vi.mock("../../auth/supabase.ts", () => ({
  fetchFromSupabase: (...args: Parameters<typeof fetch>) => fetch(...args),
}));

function fixtureId(n: number) {
  return "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
}

const company = fixtureId(1);
const reviewer = fixtureId(2);
const membership = fixtureId(3);
const action = fixtureId(4);
const reviewId = fixtureId(5);
const decisionId = fixtureId(6);
const replacementId = fixtureId(7);
const other = fixtureId(8);
const bearer = "Bearer test-session";
const membershipTime = "2026-12-01T01:02:03.123456Z";
const decidedAt = "2026-12-01T01:02:06.987654Z";
const selection = { companyId: company, actionId: action };
const approve = { decision: "approve" };
const reject = { decision: "reject" };
const edit = {
  decision: "edit",
  evidence_document_id: fixtureId(12),
  evidence_document_version_id: fixtureId(13),
};
const item = {
  company_id: company,
  action_id: action,
  run_id: fixtureId(9),
  actor_id: fixtureId(10),
  effect: "close_obligation",
  obligation_id: fixtureId(11),
  obligation_revision: 2,
  evidence_document_id: fixtureId(14),
  evidence_document_version_id: fixtureId(15),
  proposed_at: "2026-12-01T01:02:04.123456Z",
  expires_at: "2026-12-02T01:02:04.123456Z",
};
const reviewed = {
  ...item,
  review_id: reviewId,
  reviewer_id: reviewer,
  reviewer_membership_id: membership,
  reviewer_membership_updated_at: membershipTime,
  reviewed_at: "2026-12-01T01:02:05.000001Z",
};
const pendingOutcome = {
  company_id: company,
  action_id: action,
  review_id: reviewId,
  reviewer_id: reviewer,
  reviewed_at: reviewed.reviewed_at,
  expires_at: item.expires_at,
  decision_id: null,
  decided_by: null,
  decision: null,
  decided_at: null,
  replacement_action_id: null,
  execution_id: null,
  executed_at: null,
  status: "pending",
};

type RecordedCall = { name: string; body: Record<string, unknown> };
let calls: RecordedCall[];
let role: string;
let membershipUpdatedAt: string;
let rows: unknown[];
let read: Record<string, unknown>;
let onDecision: "commit" | "rollback" | "lose" | "lose_before_commit";
let denyOutcome: boolean;
let reviewResponse: Record<string, unknown>;

function session(companyId = company) {
  return {
    status: "authorized",
    verified: { user: { id: reviewer } },
    bearer,
    expiry: Date.now() + 60_000,
    companyId,
  };
}

function response(value: unknown) {
  return Response.json(value);
}

async function mockFetch(url: URL, init: RequestInit) {
  const { pathname } = url;
  expect(init.headers).toMatchObject({
    Authorization: bearer,
    Prefer: "handling=strict, timezone=UTC",
  });
  expect(init.cache).toBe("no-store");
  const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
  const name = pathname.split("/").pop() ?? "";
  calls.push({ name, body });
  if (name === "memberships") {
    expect(init.method).toBe("GET");
    expect(url.searchParams.get("company_id")).toBe("eq." + company);
    expect(url.searchParams.get("user_id")).toBe("eq." + reviewer);
    return response([
      {
        company_id: company,
        user_id: reviewer,
        id: membership,
        updated_at: membershipUpdatedAt,
        role,
      },
    ]);
  }

  expect(init.method).toBe("POST");
  expect(body).toMatchObject({
    p_company_id: company,
    p_actor_id: reviewer,
    p_membership_id: membership,
    p_membership_updated_at: membershipTime,
  });

  switch (name) {
    case "list_pending_agent_actions":
      return response(rows);
    case "review_agent_action":
      expect(body.p_action_id).toBe(action);
      return response(reviewResponse);
    case "read_agent_action_outcome":
      expect(body.p_action_id).toBe(action);
      expect(body.p_review_id).toBe(reviewId);
      if (
        denyOutcome ||
        (body.p_decision_id && body.p_decision_id !== read.decision_id)
      )
        return new Response(null, { status: 403 });
      return response(read);
    case "decide_agent_action": {
      expect(body.p_action_id).toBe(action);
      expect(body.p_review_id).toBe(reviewId);
      const choice = body.p_decision;
      const isEdit = choice === "edit";
      const status = isEdit
        ? "edited"
        : choice === "reject"
          ? "rejected"
          : "approved";
      const decision = {
        decision_id: decisionId,
        decided_by: reviewer,
        decision: choice,
        decided_at: decidedAt,
        replacement_action_id: isEdit ? replacementId : null,
      };
      if (onDecision === "lose_before_commit")
        throw new Error("Synthetic lost response");
      if (onDecision !== "rollback") {
        read = {
          ...pendingOutcome,
          ...decision,
          status,
        };
        rows = isEdit
          ? [
              {
                ...item,
                action_id: replacementId,
                evidence_document_id: body.p_evidence_document_id,
                evidence_document_version_id:
                  body.p_evidence_document_version_id,
                proposed_at: decidedAt,
                expires_at: "2026-12-02T01:02:06.987654Z",
              },
            ]
          : [];
      }
      if (onDecision === "lose") throw new Error("Synthetic lost response");
      return response({
        company_id: company,
        action_id: action,
        review_id: reviewId,
        membership_id: membership,
        membership_updated_at: membershipTime,
        ...decision,
      });
    }
    default:
      throw new Error("Unexpected endpoint");
  }
}

beforeEach(() => {
  calls = [];
  role = "admin";
  membershipUpdatedAt = membershipTime.replace("Z", "+00:00");
  rows = [item];
  read = { ...pendingOutcome };
  onDecision = "commit";
  denyOutcome = false;
  reviewResponse = {
    ...reviewed,
    membership_id: fixtureId(20),
    membership_updated_at: membershipTime,
  };
  getEquityWorkerSession.mockReset().mockImplementation(() => session());
  vi.stubGlobal("fetch", vi.fn(mockFetch));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function decisions() {
  return calls.filter(({ name }) => name === "decide_agent_action");
}

function choose(command: unknown, snapshot: unknown = reviewed) {
  return decideAgentApproval({ review: snapshot, command });
}

function lookup(command: unknown, knownId?: string) {
  return recoverAgentApproval({
    review: reviewed,
    command,
    decisionId: knownId,
  });
}

describe("agent approvals", () => {
  it("lists a bounded page and keeps the exact microsecond cursor", async () => {
    expect(await listAgentApprovals({ companyId: company, limit: 1 })).toEqual({
      status: "ok",
      actions: [item],
      next: { proposed_at: item.proposed_at, action_id: action },
    });
    rows = [];
    await listAgentApprovals({
      companyId: company,
      before: { proposed_at: item.proposed_at, action_id: action },
    });
    expect(calls.at(-1)?.body).toMatchObject({
      p_limit: 25,
      p_before_proposed_at: item.proposed_at,
      p_before_action_id: action,
    });
  });

  it("checks the active company and administrator before any RPC", async () => {
    role = "finance";
    expect(await listAgentApprovals({ companyId: company })).toEqual({
      status: "unavailable",
    });
    expect(calls.map(({ name }) => name)).toEqual(["memberships"]);

    calls = [];
    getEquityWorkerSession.mockImplementation(() => session(other));
    expect(await reviewAgentApproval(selection)).toEqual({
      status: "unavailable",
    });
    expect(calls).toEqual([]);
  });

  it("rejects hostile references, foreign rows and invalid ordering", async () => {
    expect(
      await reviewAgentApproval({
        ...selection,
        actionId: "https://example.test/",
      }),
    ).toEqual({ status: "unavailable" });
    expect(calls).toEqual([]);
    rows = [{ ...item, company_id: other }];
    expect(await listAgentApprovals({ companyId: company })).toEqual({
      status: "unavailable",
    });
    rows = [item, item];
    expect(await listAgentApprovals({ companyId: company })).toEqual({
      status: "unavailable",
    });
  });

  it("checks the exact review receipt", async () => {
    expect(await reviewAgentApproval(selection)).toEqual({
      status: "reviewed",
      review: reviewed,
    });
    expect(calls.map(({ name }) => name)).toEqual([
      "memberships",
      "review_agent_action",
      "read_agent_action_outcome",
    ]);
    read = { ...read, review_id: other };
    expect(await reviewAgentApproval(selection))
      .toEqual({ status: "unavailable" });
  });

  it.each([
    { evidence_document_version_id: other },
    { obligation_revision: item.obligation_revision + 1 },
    { actor_id: other },
    { effect: "send" },
    { expires_at: "2026-12-02T01:02:04.123457Z" },
  ])("denies a changed review snapshot %j", async (changed) => {
    expect(await choose(approve, { ...reviewed, ...changed })).toEqual({
      status: "unavailable",
    });
    expect(decisions()).toEqual([]);
  });

  it("denies changed grants and revoked authority", async () => {
    membershipUpdatedAt = "2026-12-01T01:02:03.123457Z";
    expect(await choose(approve)).toEqual({ status: "unavailable" });
    expect(calls.map(({ name }) => name)).toEqual(["memberships"]);
    membershipUpdatedAt = membershipTime;
    denyOutcome = true;
    expect(await lookup(approve)).toEqual({ status: "unavailable" });
    expect(decisions()).toEqual([]);
  });

  it("distinguishes confirmed approval and execution", async () => {
    expect(await choose(approve)).toMatchObject({
      status: "approved",
      decisionId,
      executionId: null,
    });
    expect(calls.at(-1)?.body.p_decision_id).toBe(decisionId);
    expect(decisions()).toHaveLength(1);
    read = {
      ...read,
      status: "executed",
      execution_id: other,
      executed_at: "2026-12-01T01:02:07.000001Z",
    };
    expect(await lookup(approve, decisionId)).toMatchObject({
      status: "executed",
      decisionId,
      executionId: other,
    });
    expect(decisions()).toHaveLength(1);
  });

  it.each(["expired", "unavailable"] as const)(
    "returns %s without deciding stale state",
    async (status) => {
      read = { ...read, status };
      expect(await choose(approve)).toMatchObject({ status, decisionId: null });
      expect(decisions()).toEqual([]);
    },
  );

  it("confirms rejection and never uses it to bless another choice", async () => {
    expect(await choose(reject)).toMatchObject({
      status: "rejected",
      decisionId,
    });
    expect(await lookup(approve))
      .toEqual({ status: "unavailable" });
    expect(decisions()).toHaveLength(1);
  });

  it("recovers an edit for its exact pending replacement", async () => {
    onDecision = "lose";
    expect(await choose(edit)).toMatchObject({
      status: "superseded",
      replacementActionId: replacementId,
    });
    expect(decisions()[0]?.body).toMatchObject({
      p_evidence_document_id: edit.evidence_document_id,
      p_evidence_document_version_id: edit.evidence_document_version_id,
    });
    const changed = { ...edit, evidence_document_version_id: other };
    expect(await lookup(changed)).toEqual({ status: "unavailable" });
    expect(decisions()).toHaveLength(1);
  });

  it("recovers a lost approval without another decision", async () => {
    onDecision = "lose";
    expect(await choose(approve)).toMatchObject({
      status: "approved",
      decisionId,
    });
    expect(decisions()).toHaveLength(1);
    expect(calls.at(-1)?.body).not.toHaveProperty("p_decision_id");
  });

  it("checks whether an acknowledged decision committed", async () => {
    onDecision = "rollback";
    expect(await choose(approve))
      .toEqual({ status: "unavailable" });
    expect(await lookup(approve)).toMatchObject({
      status: "pending",
      decisionId: null,
    });
    expect(decisions()).toHaveLength(1);
  });

  it("leaves a lost request pending when nothing committed", async () => {
    onDecision = "lose_before_commit";
    expect(await choose(approve)).toMatchObject({
      status: "pending",
      decisionId: null,
    });
    expect(decisions()).toHaveLength(1);
  });
});
