import {
  computeProposalIdentity,
  type ProposalReviewSummary,
} from "@opencharter/equity/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEquityWorkerSession } from "../auth/session";
import { recordEquityDecision } from "./decision-client";
import { openEquityLedgerSession } from "./ledger-read";
import {
  EquityReviewError,
  readPostingReviewPage,
  readPostingReviewPreview,
} from "./posting-review-preview";
import {
  postReviewDecision,
  readReviewMembership,
  readReviewRpc,
} from "./review-transport";

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getEquityWorkerSession: vi.fn() }));
vi.mock("./ledger-read", async (loadOriginal) => ({
  ...(await loadOriginal<typeof import("./ledger-read")>()),
  openEquityLedgerSession: vi.fn(),
}));
vi.mock("./review-transport", async (loadOriginal) => ({
  ...(await loadOriginal<typeof import("./review-transport")>()),
  postReviewDecision: vi.fn(),
  readReviewMembership: vi.fn(),
  readReviewRpc: vi.fn(),
}));

const id = (number: number) =>
  "00000000-0000-4000-8000-" + String(number).padStart(12, "0");
const bearer = "Bearer fictional-reviewer-token";
const url = "https://equity.synthetic.example";
const key = "fictional-public-key";
const companyId = id(1);
const actorId = id(2);
const membershipId = id(3);
const updatedAt = "2026-12-14T09:00:01.123456+00:00";
const identity = {
  company_id: companyId,
  actor_id: actorId,
  membership_id: membershipId,
  membership_updated_at: updatedAt,
  expected_revision: "0",
};
const grant = {
  company_id: companyId,
  user_id: actorId,
  id: membershipId,
  updated_at: updatedAt,
  role: "admin",
  workspace_scopes: [],
};
const instrument = { document_id: id(4), document_version_id: id(5) };
const consent = { document_id: id(6), document_version_id: id(7) };
const originalDate = "2026-12-07";
const laterDate = "2026-12-08";
const exactShares = "9007199254740993";
const issuer = {
  id: "issuer",
  object_type: "ISSUER",
  legal_name: "Fictional Issuer",
  formation_date: "2026-12-01",
  country_of_formation: "US",
};
const common = {
  id: "common",
  object_type: "STOCK_CLASS",
  name: "Fictional Common",
  class_type: "COMMON",
  default_id_prefix: "C-",
  initial_shares_authorized: exactShares,
  board_approval_date: "2026-12-01",
  votes_per_share: "1",
  seniority: "1",
};
function holder(id: string) {
  return {
    id,
    object_type: "STAKEHOLDER",
    name: { legal_name: "Fictional holder" },
    stakeholder_type: "INSTITUTION",
  };
}
const stock = {
  id: "source-issuance",
  object_type: "TX_STOCK_ISSUANCE",
  security_id: "source",
  custom_id: "source",
  date: originalDate,
  stakeholder_id: "founder",
  stock_class_id: common.id,
  quantity: exactShares,
  share_price: { amount: "1.2300", currency: "USD" },
  security_law_exemptions: [],
  stock_legend_ids: [],
};
const recipient = {
  ...stock,
  id: "recipient-issuance",
  security_id: "recipient",
  custom_id: "recipient",
  date: laterDate,
  stakeholder_id: "buyer",
};
const transfer = {
  id: "transfer",
  object_type: "TX_STOCK_TRANSFER",
  date: laterDate,
  security_id: stock.security_id,
  quantity: exactShares,
  resulting_security_ids: [recipient.security_id],
};
const original = [issuer, common, holder("founder"), stock];
const buyer = holder("buyer");
const appended = [buyer, transfer, recipient];
const originalRows = original.map((payload, index) => ({
  company_id: companyId,
  id: id(100 + index),
  ledger_revision: "1",
  position: index + 1,
  source: "native",
  ocf_id: payload.id,
  object_type: payload.object_type,
  payload,
}));
const postedEvidence = {
  transaction_row_id: id(103),
  instrument,
  consent: null,
};
const advancedRows = [
  ...originalRows,
  {
    ...originalRows[2]!,
    id: id(104),
    ledger_revision: "2",
    position: 1,
    ocf_id: buyer.id,
    payload: buyer,
  },
];

type ProposalIdentityInput = Parameters<typeof computeProposalIdentity>[0];
function proposal(
  objects: ProposalIdentityInput["objects"],
  evidence: ProposalIdentityInput["evidence"],
  expectedRevision = "0",
  requestNumber = 10,
) {
  const input = {
    companyId,
    requestId: id(requestNumber),
    submissionId: id(requestNumber + 20),
    actorId: id(8),
    membershipId: id(9),
    membershipUpdatedAt: updatedAt,
    proposedAt: "2026-12-14T09:00:02.999999+00:00",
    intent: "post_native",
    expectedRevision,
    objects,
    evidence,
    importContext: null,
  } as const;
  const computed = computeProposalIdentity(input);
  if (!computed.ok) throw new Error("Invalid fictional proposal");
  const summary: ProposalReviewSummary = {
    company_id: companyId,
    request_id: input.requestId,
    submission_id: input.submissionId,
    proposed_by: input.actorId,
    proposer_membership_id: input.membershipId,
    proposer_membership_updated_at: input.membershipUpdatedAt,
    proposed_at: input.proposedAt,
    expected_revision: expectedRevision,
    intent: input.intent,
    source: "native",
    batch_size: objects.length,
    batch_sha256: computed.value.batchSha256,
    review_sha256: computed.value.reviewSha256,
  };
  const selection = { ...identity, expected_revision: expectedRevision };
  return {
    input: { identity: selection, summary },
    detail: {
      ...selection,
      ...summary,
      objects,
      evidence,
      evidence_count: evidence.length,
      import_context: null,
    },
  };
}

const initial = proposal(original, [
  { ...instrument, transaction_id: stock.id, kind: "instrument" },
]);
const later = proposal(
  appended,
  [
    { ...consent, transaction_id: transfer.id, kind: "consent" },
    {
      ...instrument,
      document_version_id: id(11),
      transaction_id: recipient.id,
      kind: "instrument",
    },
  ],
  "1",
);

const verify = vi.mocked(getEquityWorkerSession);
const ledgerSession = vi.mocked(openEquityLedgerSession);
const readRpc = vi.mocked(readReviewRpc);
const readMembership = vi.mocked(readReviewMembership);
const postDecision = vi.mocked(postReviewDecision);
const dataApi = vi.fn<typeof fetch>();
type Authorized = Extract<
  Awaited<ReturnType<typeof verify>>,
  { status: "authorized" }
>;
let session: Authorized;
let ledgerConnection: Awaited<ReturnType<typeof ledgerSession>>;
let rows: typeof originalRows;
let workspaceGrant: unknown;
let storedProposal: unknown;
let evidenceItems: unknown[];

function bytes(value: unknown) {
  return Buffer.from(JSON.stringify(value));
}

function rowReply(items: unknown[], total = items.length) {
  return Response.json(items, {
    status: items.length < total ? 206 : 200,
    headers: {
      "Content-Range": items.length ? `0-${items.length - 1}/${total}` : "*/0",
      "Preference-Applied": "handling=strict, count=exact, timezone=UTC",
    },
  });
}

function useLaterLedger() {
  rows = originalRows;
  evidenceItems = [postedEvidence];
  storedProposal = later.detail;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", key);
  vi.stubGlobal("fetch", dataApi);
  session = {
    status: "authorized",
    bearer,
    expiry: Date.now() + 60_000,
    companyId,
    verified: {
      user: { id: actorId } as Authorized["verified"]["user"],
      client: {} as Authorized["verified"]["client"],
    },
  };
  ledgerConnection = {
    url,
    key,
    bearer,
    expiry: session.expiry,
    recheckSession: vi.fn(async () => {}),
    verifyBearer: vi.fn(async () => {}),
  };
  verify.mockResolvedValue(session);
  ledgerSession.mockResolvedValue(ledgerConnection);
  readMembership.mockImplementation(async (access, company, actor) => {
    expect(access.bearer).toBe(bearer);
    expect([company, actor]).toEqual([companyId, actorId]);
    return [grant];
  });
  rows = [];
  workspaceGrant = grant;
  storedProposal = initial.detail;
  evidenceItems = [];
  readRpc.mockImplementation(async (access, operation) => {
    expect(access.bearer).toBe(bearer);
    expect(operation).toBe("detail");
    return bytes(storedProposal);
  });
  dataApi.mockImplementation(async (endpoint, request) => {
    const target = new URL(String(endpoint));
    expect(new Headers(request?.headers).get("Authorization")).toBe(bearer);
    expect(request?.cache).toBe("no-store");
    if (target.pathname.endsWith("/read_equity_workspace_grant")) {
      expect(request?.body).toBe(
        JSON.stringify({
          p_company_id: companyId,
          p_actor_id: actorId,
          p_membership_id: membershipId,
          p_membership_updated_at: updatedAt,
        }),
      );
      return workspaceGrant === null
        ? Response.json(null, { status: 403 })
        : Response.json(workspaceGrant);
    }
    if (target.pathname.endsWith("/read_posted_equity_evidence")) {
      expect(request?.body).toBe(
        JSON.stringify({
          p_company_id: companyId,
          p_membership_id: membershipId,
          p_membership_updated_at: updatedAt,
          p_transaction_row_ids: [id(103)],
        }),
      );
      const { company_id, actor_id, membership_id, membership_updated_at } =
        identity;
      return Response.json({
        company_id,
        actor_id,
        membership_id,
        membership_updated_at,
        items: evidenceItems,
      });
    }
    expect(target.searchParams.get("company_id")).toBe("eq." + companyId);
    if (target.pathname.endsWith("/memberships")) {
      expect(target.searchParams.get("user_id")).toBe("eq." + actorId);
      return rowReply([grant]);
    }
    expect(target.pathname).toBe("/rest/v1/ocf_objects");
    if (target.searchParams.get("limit") === "1") {
      const head = rows.at(-1);
      if (!head) return rowReply([]);
      const { company_id, id, ledger_revision, position } = head;
      return rowReply(
        [{ company_id, id, ledger_revision, position }],
        rows.length,
      );
    }
    expect(target.searchParams.get("ledger_revision")).toBe("lte.1");
    return rowReply(rows);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("administrator posting review", () => {
  it("returns a bounded verified page and continues with the original grant and revision", async () => {
    const first = initial.input.summary;
    const second = proposal(original, [], "0", 9).input.summary;
    readRpc
      .mockResolvedValueOnce(
        bytes({ ...identity, item_count: 1, has_more: true, items: [first] }),
      )
      .mockResolvedValueOnce(
        bytes({ ...identity, item_count: 1, has_more: false, items: [second] }),
      );
    const page = await readPostingReviewPage({
      company_id: companyId,
      actor_id: actorId,
      expected_revision: "0",
      limit: 1,
    });
    expect(page).toEqual({
      identity,
      summaries: [first],
      nextCursor: {
        proposed_at: first.proposed_at,
        request_id: first.request_id,
      },
    });
    const { membership_id, membership_updated_at } = page.identity;
    await expect(
      readPostingReviewPage({
        company_id: companyId,
        actor_id: actorId,
        expected_revision: page.identity.expected_revision,
        grant: { membership_id, membership_updated_at },
        before: page.nextCursor,
        limit: 1,
      }),
    ).resolves.toEqual({ identity, summaries: [second], nextCursor: null });
    expect(readRpc.mock.calls[1]?.[2]).toEqual({
      p_company_id: companyId,
      p_membership_id: membershipId,
      p_membership_updated_at: updatedAt,
      p_expected_revision: "0",
      p_limit: 1,
      p_before_proposed_at: first.proposed_at,
      p_before_request_id: first.request_id,
    });
  });

  it("binds the initial review and supplies only the verified identity and summary to T78", async () => {
    const review = await readPostingReviewPreview(initial.input);
    expect(review.display).toMatchObject({
      expectedRevision: "0",
      revision: "1",
      priorAsOf: null,
      asOf: originalDate,
      proposedBy: initial.input.summary.proposed_by,
      proposedAt: initial.input.summary.proposed_at,
      objects: original,
      effects: {
        securities: [
          {
            id: stock.security_id,
            before: null,
            after: { shares: exactShares },
          },
        ],
      },
      evidence: [
        {
          transaction_id: stock.id,
          transaction_row_id: null,
          instrument,
          consent: null,
        },
      ],
    });
    expect(review.confirmation).toEqual(initial.input);
    expect(Object.isFrozen(review.confirmation.identity)).toBe(true);
    expect(Object.isFrozen(review.confirmation.summary)).toBe(true);
    expect(postDecision).not.toHaveBeenCalled();

    const receipt = {
      ...identity,
      intent: initial.input.summary.intent,
      request_id: initial.input.summary.request_id,
      review_sha256: initial.input.summary.review_sha256,
      decision: "reject",
      decision_id: id(50),
      decided_at: "2026-12-14T09:01:01+00:00",
    };
    postDecision.mockImplementationOnce(async (_, __, request, dispatch) => {
      request.check();
      dispatch.before();
      dispatch.onDispatch();
      return bytes(receipt);
    });
    readRpc.mockResolvedValueOnce(bytes(initial.detail));
    readRpc.mockResolvedValueOnce(bytes(receipt));
    await expect(
      recordEquityDecision({ ...review.confirmation, decision: "reject" }),
    ).resolves.toEqual({
      status: "recorded",
      receipt,
      posting: { status: "not_requested" },
    });
    expect(postDecision).toHaveBeenCalledOnce();
  });

  it("joins exact posted and proposed versions and reports each replay finding independently", async () => {
    useLaterLedger();
    const review = await readPostingReviewPreview(later.input);
    expect(review.display).toMatchObject({
      expectedRevision: "1",
      revision: "2",
      priorAsOf: laterDate,
      objects: appended,
      effects: {
        securities: [
          {
            id: recipient.security_id,
            before: null,
            after: { shares: exactShares },
          },
          {
            id: stock.security_id,
            before: { shares: exactShares },
            after: null,
          },
        ],
      },
      evidence: [
        { ...postedEvidence, transaction_id: stock.id },
        {
          transaction_id: transfer.id,
          instrument: null,
          consent,
          transaction_row_id: null,
        },
        {
          transaction_id: recipient.id,
          transaction_row_id: null,
          instrument: { ...instrument, document_version_id: id(11) },
          consent: null,
        },
      ],
    });
    expect(review.display.checks.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "corporate_consent_missing",
          subjectId: stock.id,
        }),
        expect.objectContaining({
          code: "instrument_evidence_missing",
          subjectId: transfer.id,
        }),
        expect.objectContaining({
          code: "corporate_consent_missing",
          subjectId: recipient.id,
        }),
        expect.objectContaining({
          code: "posting_approval_missing",
          subjectId: recipient.id,
        }),
      ]),
    );
    expect(readRpc).toHaveBeenCalledTimes(2);
    expect(ledgerConnection.verifyBearer).toHaveBeenCalledOnce();
    expect(postDecision).not.toHaveBeenCalled();
  });

  it("rejects incomplete posted evidence", async () => {
    useLaterLedger();
    evidenceItems = [];
    await expect(readPostingReviewPreview(later.input)).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(readRpc).toHaveBeenCalledTimes(1);
  });

  it("rejects an advanced head even when the first pending detail looked current", async () => {
    useLaterLedger();
    rows = advancedRows;
    await expect(readPostingReviewPreview(later.input)).rejects.toMatchObject({
      code: "changed",
    });
    expect(readRpc).toHaveBeenCalledTimes(1);
  });

  it("rechecks pending state after computing the preview", async () => {
    readRpc.mockResolvedValueOnce(bytes(initial.detail));
    readRpc.mockRejectedValueOnce(new EquityReviewError("changed"));
    const preview = readPostingReviewPreview(initial.input);
    await expect(preview).rejects.toMatchObject({ code: "changed" });
    expect(ledgerConnection.verifyBearer).toHaveBeenCalledOnce();
  });

  it("rejects a forged summary before loading the ledger or issuing any decision", async () => {
    await expect(
      readPostingReviewPreview({
        ...initial.input,
        summary: { ...initial.input.summary, proposed_by: id(99) },
      }),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(ledgerSession).not.toHaveBeenCalled();
    expect(postDecision).not.toHaveBeenCalled();
  });

  it.each([
    ["revoked grant", null],
    ["replacement grant", { ...grant, id: id(30) }],
    [
      "edited grant",
      { ...grant, updated_at: "2026-12-14T09:00:01.123457+00:00" },
    ],
    ["removed administrator role", { ...grant, role: "member" }],
  ])("fails closed before release with a %s", async (_, replacement) => {
    readRpc.mockResolvedValueOnce(bytes(initial.detail));
    readRpc.mockImplementationOnce(async () => {
      workspaceGrant = replacement;
      return bytes(initial.detail);
    });
    const preview = readPostingReviewPreview(initial.input);
    await expect(preview).rejects.toMatchObject({ code: "forbidden" });
    expect(readRpc).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["workspace", { companyId: id(55) }, "forbidden"],
    ["caller", { verified: { user: { id: id(56) } } }, "forbidden"],
    ["bearer", { bearer: "Bearer other-fictional-token" }, "unauthenticated"],
  ])("rejects a changed current %s", async (_, changed, code) => {
    readRpc.mockResolvedValueOnce(bytes(initial.detail));
    readRpc.mockImplementationOnce(async () => {
      verify.mockResolvedValue({ ...session, ...changed } as Authorized);
      return bytes(initial.detail);
    });
    const preview = readPostingReviewPreview(initial.input);
    await expect(preview).rejects.toMatchObject({ code });
  });

  it("does not substitute a newly opened ledger session", async () => {
    ledgerSession.mockResolvedValue({
      ...ledgerConnection,
      bearer: "Bearer other-fictional-token",
    });
    const preview = readPostingReviewPreview(initial.input);
    await expect(preview).rejects.toMatchObject({ code: "unauthenticated" });
    expect(readRpc).toHaveBeenCalledTimes(1);
  });

  it("honors cancellation during the snapshot read", async () => {
    const cancellation = new AbortController();
    ledgerSession.mockImplementationOnce(async () => {
      cancellation.abort();
      return ledgerConnection;
    });
    await expect(
      readPostingReviewPreview(initial.input, cancellation.signal),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(readRpc).toHaveBeenCalledTimes(1);
    expect(postDecision).not.toHaveBeenCalled();
  });

  it("returns fixed diagnostics when a digest-valid proposal fails actual replay", async () => {
    const invalidIssuance = { ...stock, stakeholder_id: "missing-holder" };
    const bad = proposal([...original.slice(0, -1), invalidIssuance], []);
    storedProposal = bad.detail;
    await expect(readPostingReviewPreview(bad.input)).rejects.toMatchObject({
      code: "unavailable",
      message: "Equity review is unavailable.",
    });
    expect(ledgerConnection.verifyBearer).toHaveBeenCalledOnce();
    expect(readRpc).toHaveBeenCalledTimes(1);
  });
});
