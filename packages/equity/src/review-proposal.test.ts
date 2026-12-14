import { describe, expect, it } from "vitest";
import {
  computeProposalIdentity,
  decodeOcfJsonBytes,
  decodeOcfPackage,
  encodeOcfPackage,
  OCF_JSON_MAX_BYTES,
  parseApprovedEquityProposal,
  parseEquityDecisionReceipt,
  parsePendingEquityPage,
  parsePendingEquityProposal,
  PROPOSAL_JSON_MAX_BYTES,
  type ProposalIdentity,
  type ProposalIdentityInput,
  type ProposalReviewSummary,
} from "@opencharter/equity/server";
import answers from "./ocf/proposal-identity.vectors.json";

const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
const uuid = (digit: string) => `${digit}0000000-0000-4000-8000-000000000001`;
const issuance = {
  id: "issuance",
  object_type: "TX_STOCK_ISSUANCE",
  date: "2026-12-14",
  security_id: "security",
  custom_id: "certificate",
  stakeholder_id: "holder",
  stock_class_id: "common",
  share_price: { amount: "1.2300", currency: "USD" },
  quantity: "9007199254740993.1250",
  stock_legend_ids: [],
  security_law_exemptions: [],
  comments: [
    'Quote " slash / backslash \\ newline\n\t\r\b\f\u001f',
    "é e\u0301 😀\u2028\u2029",
  ],
};
const holder = {
  id: "holder",
  object_type: "STAKEHOLDER",
  stakeholder_type: "INSTITUTION",
  name: { legal_name: "Synthetic Holder" },
};
const issuer = {
  id: "issuer",
  object_type: "ISSUER",
  legal_name: "Synthetic Issuer",
  formation_date: "2020-01-01",
  country_of_formation: "US",
  country_subdivision_of_formation: "DE",
};
const instrument = {
  transaction_id: "issuance",
  kind: "instrument",
  document_id: uuid("6"),
  document_version_id: uuid("7"),
};
const consent = {
  ...instrument,
  kind: "consent",
  document_id: "60000000-0000-4000-8000-000000000002",
  document_version_id: "70000000-0000-4000-8000-000000000002",
};
const native: ProposalIdentityInput = {
  companyId: uuid("1"),
  requestId: uuid("2"),
  submissionId: uuid("3"),
  actorId: uuid("4"),
  membershipId: uuid("5"),
  membershipUpdatedAt: "2024-02-29T18:29:59.000007+00:00",
  proposedAt: "2026-12-14T01:02:03.456789+00:00",
  intent: "post_native",
  expectedRevision: "9007199254740993",
  objects: [issuance, holder],
  evidence: [instrument, consent],
  importContext: null,
};
const importContext = {
  ocf_version: "1.2.1",
  issuer_id: issuer.id,
  package_sha256: "ab".repeat(32),
  as_of: "2026-12-14",
  generated_at: "2026-12-14T06:07:08.9000+00:00",
  comments: ["First", "Second"],
};
const imported: ProposalIdentityInput = {
  ...native,
  intent: "import_ocf",
  objects: [issuer, ...native.objects],
  importContext,
};

function responses(
  input: ProposalIdentityInput = native,
  digests?: ProposalIdentity,
) {
  if (!digests) {
    const computed = computeProposalIdentity(input);
    if (!computed.ok) throw new Error(computed.message);
    digests = computed.value;
  }
  const identity = {
    company_id: input.companyId,
    actor_id: uuid("8"),
    membership_id: uuid("9"),
    membership_updated_at: "2026-12-14T01:02:03.456788+00:00",
    expected_revision: input.expectedRevision,
  };
  const target = {
    company_id: input.companyId,
    expected_revision: input.expectedRevision,
    intent: input.intent,
    request_id: input.requestId,
    review_sha256: digests.reviewSha256,
  };
  const summary: ProposalReviewSummary = {
    ...target,
    submission_id: input.submissionId,
    proposed_by: input.actorId,
    proposer_membership_id: input.membershipId,
    proposer_membership_updated_at: input.membershipUpdatedAt,
    proposed_at: input.proposedAt,
    source: input.intent === "post_native" ? "native" : "external",
    batch_size: input.objects.length,
    batch_sha256: digests.batchSha256,
  };
  const contents = {
    ...summary,
    objects: input.objects,
    evidence: input.evidence,
    evidence_count: input.evidence.length,
    import_context: input.importContext,
  };
  const decisionTarget = {
    ...identity,
    ...target,
    decision_id: uuid("a"),
  };
  const approval = {
    ...decisionTarget,
    decision: "approve",
    decided_at: "2026-12-14T01:03:00.000001+00:00",
  } as const;

  return {
    identity,
    summary,
    pending: { ...identity, ...contents },
    approved: { ...contents, approval },
    review: { identity, summary },
    execution: { ...decisionTarget, batch_sha256: summary.batch_sha256 },
    decisionTarget,
  };
}

describe("complete Equity proposal RPC contracts", () => {
  it.each([
    ["native", native],
    ["import", imported],
  ] as const)(
    "binds both %s representations to independent PostgreSQL digests",
    (label, input) => {
      const { identity, summary, pending, approved, review, execution } =
        responses(input, answers[label]);
      const page = parsePendingEquityPage(
        bytes({
          ...identity,
          items: [summary],
          item_count: 1,
          has_more: false,
        }),
        identity,
      );
      expect(page?.value.items).toEqual([summary]);
      const selection = page?.value.items[0];
      if (!selection) throw new Error("Missing synthetic proposal summary");
      expect(
        parsePendingEquityProposal(bytes(pending), {
          ...review,
          summary: selection,
        }),
      ).toEqual(pending);
      expect(parseApprovedEquityProposal(bytes(approved), execution)).toEqual(
        approved,
      );
    },
  );

  it.each([
    { company_id: uuid("f") },
    { expected_revision: "9007199254740992" },
    { request_id: uuid("f") },
    { submission_id: uuid("f") },
    { proposed_by: uuid("f") },
    { proposer_membership_id: uuid("f") },
    { proposer_membership_updated_at: "2024-02-29T18:29:59.000008+00:00" },
    { proposed_at: "2026-12-14T01:02:03.456788+00:00" },
    { review_sha256: "0".repeat(64) },
    { batch_sha256: "0".repeat(64) },
    { intent: "import_ocf", source: "external", import_context: importContext },
    { source: "external" },
    { batch_size: 1 },
    { evidence_count: 1 },
    { evidence: undefined },
    { import_context: undefined },
    { objects: [{ ...issuance, quantity: "9007199254740993.1251" }, holder] },
    { objects: [holder, issuance] },
    { evidence: [{ ...instrument, document_version_id: uuid("f") }, consent] },
    { evidence: [consent, instrument] },
    { extra_field: "opaque" },
  ])("denies substitutions in either full result %#", (patch) => {
    const { pending, approved, review, execution } = responses();
    expect(
      parsePendingEquityProposal(bytes({ ...pending, ...patch }), review),
    ).toBeUndefined();
    expect(
      parseApprovedEquityProposal(bytes({ ...approved, ...patch }), execution),
    ).toBeUndefined();
  });

  it.each([
    { company_id: uuid("f") },
    { actor_id: uuid("f") },
    { membership_id: uuid("f") },
    { membership_updated_at: "2026-12-14T01:02:03.456787+00:00" },
    { expected_revision: "9007199254740992" },
  ])("requires the independently verified admin grant %#", (patch) => {
    const { pending, approved, review, execution } = responses();
    expect(
      parsePendingEquityProposal(bytes({ ...pending, ...patch }), review),
    ).toBeUndefined();
    expect(
      parseApprovedEquityProposal(
        bytes({ ...approved, approval: { ...approved.approval, ...patch } }),
        execution,
      ),
    ).toBeUndefined();
  });

  it.each([
    { request_id: uuid("f") },
    { decision_id: uuid("f") },
    { decision_id: undefined },
    { decided_at: "2026-12-14T01:03:00.0000001+00:00" },
    { intent: "import_ocf" },
    { review_sha256: "0".repeat(64) },
    { extra_field: "opaque" },
    { decision: "reject" },
  ])("denies substituted or ambiguous approval metadata %#", (patch) => {
    const { approved, execution } = responses();
    const approval = { ...approved.approval, ...patch };
    expect(
      parseApprovedEquityProposal(bytes({ ...approved, approval }), execution),
    ).toBeUndefined();
  });

  it("keeps recovery of an exact rejection separate from pending or execution input", () => {
    const { pending, approved, review, execution, decisionTarget } =
      responses();
    const rejection = { ...approved.approval, decision: "reject" } as const;
    const intended = { ...decisionTarget, decision: "reject" } as const;
    expect(parseEquityDecisionReceipt(bytes(rejection), intended)).toEqual(
      rejection,
    );
    expect(
      parseApprovedEquityProposal(bytes(rejection), execution),
    ).toBeUndefined();
    expect(
      parseApprovedEquityProposal(bytes(pending), execution),
    ).toBeUndefined();
    expect(parsePendingEquityProposal(bytes(approved), review)).toBeUndefined();
  });

  it.each([
    { objects: [{ ...issuance, quantity: 7 }, holder] },
    { objects: [{ ...issuance, object_type: "TX_UNSUPPORTED" }, holder] },
    { objects: [issuance, issuance] },
    { objects: [{ ...holder, id: "" }], evidence: [] },
    { objects: [holder], evidence: [instrument] },
    { evidence: [{ ...instrument, transaction_id: holder.id }] },
    { evidence: [{ ...instrument, transaction_id: issuance.security_id }] },
    { evidence: [instrument, { ...instrument, document_id: uuid("f") }] },
    { evidence: [{ ...instrument, kind: "other" }] },
    { evidence: [{ ...instrument, document_id: "https://example.invalid/" }] },
    { evidence: [{ ...instrument, extra_field: "opaque" }] },
    { evidence: [{ ...instrument, document_version_id: null }] },
  ])("rejects structural violations even with matching digests %#", (patch) => {
    const { pending, approved, review, execution } = responses({
      ...native,
      ...patch,
    });
    expect(parsePendingEquityProposal(bytes(pending), review)).toBeUndefined();
    expect(
      parseApprovedEquityProposal(bytes(approved), execution),
    ).toBeUndefined();
  });

  it.each([
    { importContext: { ...importContext, ocf_version: "1.2.0" } },
    { importContext: { ...importContext, issuer_id: holder.id } },
    { importContext: { ...importContext, generated_at: "2026-12-14" } },
    { importContext: { ...importContext, as_of: "2026-02-30" } },
    { importContext: { ...importContext, comments: [1] } },
    { importContext: { ...importContext, package_sha256: "AB".repeat(32) } },
    { importContext: { ...importContext, extra_field: "opaque" } },
    { objects: [...imported.objects, { ...issuer, id: "other-issuer" }] },
    {
      objects: [
        ...imported.objects,
        {
          object_type: "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT",
          id: "issuer-adjustment",
          issuer_id: "other-issuer",
          date: "2026-12-14",
          new_shares_authorized: "73",
        },
      ],
    },
  ])(
    "rejects invalid import context even with matching digests %#",
    (patch) => {
      const { pending, approved, review, execution } = responses({
        ...imported,
        ...patch,
      });
      expect(
        parsePendingEquityProposal(bytes(pending), review),
      ).toBeUndefined();
      expect(
        parseApprovedEquityProposal(bytes(approved), execution),
      ).toBeUndefined();
    },
  );

  it("binds import context itself to the authorized review digest", () => {
    const { pending, approved, review, execution } = responses(imported);
    const context = {
      import_context: { ...importContext, comments: ["Changed context"] },
    };
    expect(
      parsePendingEquityProposal(bytes({ ...pending, ...context }), review),
    ).toBeUndefined();
    expect(
      parseApprovedEquityProposal(
        bytes({ ...approved, ...context }),
        execution,
      ),
    ).toBeUndefined();
  });

  it("accepts instrument or consent links to both official stakeholder change events", () => {
    const event = { date: issuance.date, stakeholder_id: holder.id };
    const relationship = {
      ...event,
      id: "relationship",
      object_type: "CE_STAKEHOLDER_RELATIONSHIP",
      relationship_started: "INVESTOR",
    };
    const status = {
      ...event,
      id: "status",
      object_type: "CE_STAKEHOLDER_STATUS",
      new_status: "ACTIVE",
    };
    const { pending, approved, review, execution } = responses({
      ...native,
      objects: [holder, relationship, status, issuance],
      evidence: [
        { ...instrument, transaction_id: relationship.id },
        { ...consent, transaction_id: status.id },
      ],
    });
    expect(parsePendingEquityProposal(bytes(pending), review)).toEqual(pending);
    expect(parseApprovedEquityProposal(bytes(approved), execution)).toEqual(
      approved,
    );
  });

  it("rejects invalid, truncated, duplicate, inexact and oversized scalar bytes", () => {
    const { pending, approved, review, execution } = responses();
    const damaged = (value: typeof pending | typeof approved) => [
      bytes([value]),
      bytes(value).subarray(0, -1),
      Buffer.concat([Buffer.from([0xff]), bytes(value)]),
      Buffer.from(
        JSON.stringify(value).replace(
          '"batch_size":2',
          String.raw`"batch_size":2,"\u0062atch_size":2`,
        ),
      ),
      Buffer.from(
        JSON.stringify(value).replace(
          '"batch_size":2',
          '"batch_size":2.0000000000000001',
        ),
      ),
      Buffer.alloc(PROPOSAL_JSON_MAX_BYTES + 1, " "),
    ];
    for (const raw of damaged(pending))
      expect(parsePendingEquityProposal(raw, review)).toBeUndefined();
    for (const raw of damaged(approved))
      expect(parseApprovedEquityProposal(raw, execution)).toBeUndefined();
  });

  it("accepts a bounded multi-file envelope above the OCF file byte ceiling", () => {
    const comments = Array<string>(232).fill("a".repeat(12_000));
    const files = encodeOcfPackage(
      [
        issuer,
        ...Array.from({ length: 3 }, (_, index) => ({
          ...holder,
          id: `holder-${index}`,
          comments,
        })),
      ],
      {
        as_of: importContext.as_of,
        generated_at: importContext.generated_at,
        comments: Array<string>(4).fill("b".repeat(16_000)),
      },
    );
    if (!files.ok) throw new Error(files.message);
    const packed = decodeOcfPackage(files.value);
    if (!packed.ok) throw new Error(packed.message);
    const { pending, approved, review, execution } = responses({
      ...imported,
      objects: packed.value.objects,
      importContext: packed.value.importContext,
      evidence: [],
    });
    const pendingBytes = bytes(pending);
    const approvedBytes = bytes(approved);
    for (const raw of [pendingBytes, approvedBytes]) {
      expect(raw.length).toBeGreaterThan(OCF_JSON_MAX_BYTES);
      expect(decodeOcfJsonBytes(raw)).toMatchObject({ code: "input_limit" });
    }
    expect(parsePendingEquityProposal(pendingBytes, review)?.batch_size).toBe(
      4,
    );
    expect(
      parseApprovedEquityProposal(approvedBytes, execution)?.batch_size,
    ).toBe(4);
  });
});
