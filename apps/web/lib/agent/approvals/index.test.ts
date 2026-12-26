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
vi.mock("@opencharter/core/server/agent-verified-fetch", () => ({
  createAgentSupabaseFetch: () => (input: URL, init: RequestInit) =>
    fetch(input, { ...init, redirect: "error" }),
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
  membership_id: fixtureId(20),
  membership_updated_at: "2026-12-01T01:02:03.123455Z",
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
let receiptProposal: Record<string, unknown>;
let replacement: Record<string, unknown> | null;
let onDecision: "commit" | "rollback" | "lose" | "lose_before_commit";
let denyReceipt: boolean;
let proposalOnCommit: Record<string, unknown>;
let replacementOnCommit: Record<string, unknown>;
let replacementState: "pending" | "rejected" | "executed" | "expired";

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
      return response(reviewed);
    case "read_agent_action_receipt":
      expect(body.p_action_id).toBe(action);
      expect(body.p_review_id).toBe(reviewId);
      if (
        denyReceipt ||
        (body.p_decision_id && body.p_decision_id !== read.decision_id)
      )
        return new Response(null, { status: 403 });
      return response({
        proposal: receiptProposal,
        outcome: read,
        replacement,
      });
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
        receiptProposal = { ...reviewed, ...proposalOnCommit };
        if (isEdit) {
          replacement = {
            company_id: company,
            action_id: replacementId,
            parent_action_id: action,
            parent_decision_id: decisionId,
            evidence_document_id: body.p_evidence_document_id,
            evidence_document_version_id: body.p_evidence_document_version_id,
            ...replacementOnCommit,
          };
        }
        rows =
          replacement && replacementState === "pending"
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
  receiptProposal = { ...reviewed };
  replacement = null;
  onDecision = "commit";
  denyReceipt = false;
  proposalOnCommit = {};
  replacementOnCommit = {};
  replacementState = "pending";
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

function lookup(
  command: unknown,
  knownId?: string,
  snapshot: unknown = reviewed,
) {
  return recoverAgentApproval({
    review: snapshot,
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
      "read_agent_action_receipt",
    ]);
    read = { ...read, review_id: other };
    expect(await reviewAgentApproval(selection)).toEqual({
      status: "unavailable",
    });
    read = { ...pendingOutcome };
    receiptProposal = { ...reviewed, evidence_document_id: other };
    expect(await reviewAgentApproval(selection)).toEqual({
      status: "unavailable",
    });
  });

  it.each([
    { evidence_document_version_id: other },
    { obligation_revision: item.obligation_revision + 1 },
    { actor_id: other },
    { run_id: other },
    { membership_id: other },
    { membership_updated_at: membershipTime },
    { effect: "send" },
    { expires_at: "2026-12-02T01:02:04.123457Z" },
  ])("denies a changed review snapshot %j", async (changed) => {
    expect(await choose(approve, { ...reviewed, ...changed })).toEqual({
      status: "unavailable",
    });
    expect(decisions()).toEqual([]);
  });

  it.each([
    { evidence_document_id: other },
    { evidence_document_version_id: other },
    { obligation_revision: item.obligation_revision + 1 },
    { actor_id: other },
    { run_id: other },
    { membership_id: other },
    { membership_updated_at: membershipTime },
  ])("denies changed snapshots on committed receipts %j", async (changed) => {
    expect(await choose(approve)).toMatchObject({ status: "approved" });
    const snapshot = { ...reviewed, ...changed };
    expect(await lookup(approve, decisionId, snapshot)).toEqual({
      status: "unavailable",
    });
    expect(await choose(approve, snapshot)).toEqual({ status: "unavailable" });
    expect(decisions()).toHaveLength(1);
  });

  it.each(["commit", "lose"] as const)(
    "rechecks the reviewed snapshot after the decision response mode %s",
    async (mode) => {
      onDecision = mode;
      proposalOnCommit = { obligation_revision: item.obligation_revision + 1 };
      expect(await choose(approve)).toEqual({ status: "unavailable" });
      expect(decisions()).toHaveLength(1);
    },
  );

  it("denies changed grants and revoked authority", async () => {
    membershipUpdatedAt = "2026-12-01T01:02:03.123457Z";
    expect(await choose(approve)).toEqual({ status: "unavailable" });
    expect(calls.map(({ name }) => name)).toEqual(["memberships"]);
    membershipUpdatedAt = membershipTime;
    denyReceipt = true;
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
    expect(await lookup(approve)).toEqual({ status: "unavailable" });
    expect(decisions()).toHaveLength(1);
  });

  it.each(["rejected", "executed", "expired"] as const)(
    "recovers a lost edit after its replacement is %s",
    async (status) => {
      onDecision = "lose";
      replacementState = status;
      expect(await choose(edit)).toMatchObject({
        status: "superseded",
        decisionId,
        replacementActionId: replacementId,
      });
      expect(decisions()[0]?.body).toMatchObject({
        p_evidence_document_id: edit.evidence_document_id,
        p_evidence_document_version_id: edit.evidence_document_version_id,
      });
      expect(await lookup(edit, decisionId)).toMatchObject({
        status: "superseded",
        replacementActionId: replacementId,
      });
      const changed = { ...edit, evidence_document_version_id: other };
      expect(await lookup(changed)).toEqual({ status: "unavailable" });
      expect(await choose(changed)).toEqual({ status: "unavailable" });
      expect(
        calls.some(({ name }) => name === "list_pending_agent_actions"),
      ).toBe(false);
      expect(decisions()).toHaveLength(1);
    },
  );

  it("confirms an acknowledged edit with its exact receipt", async () => {
    expect(await choose(edit)).toMatchObject({
      status: "superseded",
      decisionId,
      replacementActionId: replacementId,
    });
    expect(calls.at(-1)?.body.p_decision_id).toBe(decisionId);
  });

  it.each([
    { company_id: other },
    { action_id: other },
    { parent_action_id: other },
    { parent_decision_id: other },
    { evidence_document_id: other },
    { evidence_document_version_id: other },
  ])("denies edits with changed replacement fields %j", async (changed) => {
    replacementOnCommit = changed;
    expect(await choose(edit)).toEqual({ status: "unavailable" });
    expect(decisions()).toHaveLength(1);
  });

  it("denies lost edits without exact replacement evidence", async () => {
    onDecision = "lose";
    replacementOnCommit = { evidence_document_id: other };
    expect(await choose(edit)).toEqual({ status: "unavailable" });
    replacement = null;
    expect(await lookup(edit, decisionId)).toEqual({ status: "unavailable" });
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
    expect(await choose(approve)).toEqual({ status: "unavailable" });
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
