import { describe, expect, it } from "vitest";
import {
  equityReviewMetadataLimits,
  matchesEquityDecisionReceipt,
  matchesProposalReviewSummary,
  parseEquityDecisionReceipt,
  parsePendingEquityPage,
  proposalReviewSummarySchema,
  type EquityDecisionExpectation,
  type EquityDecisionReceipt,
  type ProposalReviewSummary,
} from "./review-metadata.ts";

const id = (value: number) =>
  `00000000-0000-0000-0000-${value.toString(16).padStart(12, "0")}`;
const version = "2026-02-03T04:05:06.123456+00:00";
const changedVersion = "2026-02-03T04:05:06.123457+00:00";
const newest = "2026-02-03T04:05:07.123451+00:00";
const older = "2026-02-03T04:05:07.12345+00:00";
const reviewSha = "ab".repeat(32);
const batchSha = "cd".repeat(32);
const admin = {
  company_id: id(1),
  actor_id: id(2),
  membership_id: id(3),
  membership_updated_at: version,
  expected_revision: "9223372036854775806",
};

function summary(request: number, proposedAt = newest): ProposalReviewSummary {
  return {
    company_id: admin.company_id,
    expected_revision: admin.expected_revision,
    batch_size: 4096,
    request_id: id(request),
    intent: "post_native",
    source: "native",
    submission_id: id(request + 100),
    proposed_by: id(4),
    proposer_membership_id: id(5),
    proposer_membership_updated_at: version,
    proposed_at: proposedAt,
    batch_sha256: batchSha,
    review_sha256: reviewSha,
  };
}

const page = (items: unknown[], hasMore = false) => ({
  ...admin,
  item_count: items.length,
  has_more: hasMore,
  items,
});
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
const intendedDecision: EquityDecisionExpectation = {
  ...admin,
  request_id: id(10),
  review_sha256: reviewSha,
  decision: "approve",
  intent: "post_native",
};
const decisionReceipt: EquityDecisionReceipt = {
  ...intendedDecision,
  decision_id: id(11),
  decided_at: "2026-02-03T04:05:08+00:00",
};

describe("pending Equity queue pages", () => {
  it("uses descending PostgreSQL UUID ties and preserves microseconds across pages", () => {
    const first = page([summary(0x10), summary(0x0f)], true);
    const start = parsePendingEquityPage(bytes(first), { ...admin, limit: 2 });
    const cursor = { proposed_at: newest, request_id: id(0x0f) };
    expect(start).toEqual({ value: first, nextCursor: cursor });

    const last = page([
      summary(0x0e),
      { ...summary(0x20, older), intent: "import_ocf", source: "external" },
    ]);
    expect(
      parsePendingEquityPage(bytes(last), {
        ...admin,
        limit: 2,
        before: cursor,
      }),
    ).toEqual({ value: last, nextCursor: null });
  });

  it("accepts empty and short final pages, including after a cursor", () => {
    const before = { proposed_at: newest, request_id: id(20) };
    for (const items of [[], [summary(19)]]) {
      const value = page(items);
      expect(parsePendingEquityPage(bytes(value), admin)).toEqual({
        value,
        nextCursor: null,
      });
      expect(
        parsePendingEquityPage(bytes(value), { ...admin, before }),
      ).toEqual({
        value,
        nextCursor: null,
      });
    }
  });

  it("uses the SQL default and accepts a maximal page within the wire cap", () => {
    const items = Array.from({ length: 50 }, (_, index) =>
      summary(100 - index),
    );
    const first = page(items.slice(0, 25), true);
    expect(parsePendingEquityPage(bytes(first), admin)?.value).toEqual(first);
    const max = page(items, true);
    // Match the PostgreSQL JSONB spacing while using the longest field values.
    const encoded = Buffer.from(JSON.stringify(max).replace(/,|":/g, "$& "));
    expect(
      parsePendingEquityPage(encoded, { ...admin, limit: 50 })?.value,
    ).toEqual(max);
    expect(parsePendingEquityPage(encoded, admin)).toBeUndefined();
  });

  it.each([
    ["at the cursor", summary(20)],
    ["above the cursor UUID", summary(21)],
    [
      "above the cursor timestamp",
      summary(19, "2026-02-03T04:05:07.123452+00:00"),
    ],
    ["a rewritten copy of the cursor request", summary(20, older)],
  ])("denies a continuation item %s", (_case, item) => {
    const before = { proposed_at: newest, request_id: id(20) };
    expect(
      parsePendingEquityPage(bytes(page([item])), { ...admin, before }),
    ).toBeUndefined();
  });

  it.each([
    ["ascending UUID ties", [summary(19), summary(20)]],
    ["ascending microseconds", [summary(20, older), summary(19)]],
    ["an exact duplicate", [summary(20), summary(20)]],
    [
      "a duplicate request at another timestamp",
      [summary(20), summary(20, older)],
    ],
    [
      "a duplicate submission",
      [summary(20), { ...summary(19), submission_id: id(120) }],
    ],
  ])("denies %s", (_case, items) => {
    expect(parsePendingEquityPage(bytes(page(items)), admin)).toBeUndefined();
  });

  it.each([
    ["a different company", { company_id: id(30) }],
    ["a different actor", { actor_id: id(30) }],
    ["a different grant", { membership_id: id(30) }],
    [
      "a grant one microsecond newer",
      { membership_updated_at: changedVersion },
    ],
    ["a stale revision", { expected_revision: "9223372036854775805" }],
    ["a mismatched count", { item_count: 0 }],
    ["a string count", { item_count: "1" }],
    ["a partial page with more items", { has_more: true }],
    ["an unknown field", { cursor: null }],
  ])("denies a page with %s", (_case, patch) => {
    expect(
      parsePendingEquityPage(
        bytes({ ...page([summary(20)]), ...patch }),
        admin,
      ),
    ).toBeUndefined();
  });

  it.each([
    ["a cross-company item", { company_id: id(30) }],
    ["an item at a different revision", { expected_revision: "0" }],
    ["an unexpected object", { objects: [] }],
    ["an invalid revision", { expected_revision: "9223372036854775807" }],
    ["a numeric revision", { expected_revision: 0 }],
    ["an invalid intent", { intent: "execute_approved" }],
    ["a source inconsistent with intent", { source: "external" }],
    ["an invalid request UUID", { request_id: "not-a-uuid" }],
    ["an uppercase digest", { review_sha256: reviewSha.toUpperCase() }],
    ["a truncated digest", { batch_sha256: batchSha.slice(1) }],
    ["a missing submission ID", { submission_id: undefined }],
    ["a missing proposer", { proposed_by: undefined }],
    ["an empty batch", { batch_size: 0 }],
    ["an overfull batch", { batch_size: 4097 }],
    ["an impossible timestamp", { proposed_at: "2026-02-30T04:05:07+00:00" }],
    ["a truncated timestamp", { proposed_at: "2026-02-03T04:05:07.123451" }],
    [
      "an excess fractional digit",
      { proposed_at: "2026-02-03T04:05:07.1234511+00:00" },
    ],
    [
      "a noncanonical fraction",
      { proposed_at: "2026-02-03T04:05:07.123450+00:00" },
    ],
    [
      "a missing proposer version",
      { proposer_membership_updated_at: undefined },
    ],
  ])("denies %s", (_case, patch) => {
    expect(
      parsePendingEquityPage(
        bytes(page([{ ...summary(20), ...patch }])),
        admin,
      ),
    ).toBeUndefined();
  });

  it("denies invalid requested bounds and an incomplete cursor", () => {
    const value = bytes(page([summary(20)]));
    expect(
      parsePendingEquityPage(value, { ...admin, limit: 0 }),
    ).toBeUndefined();
    expect(
      parsePendingEquityPage(value, { ...admin, limit: 51 }),
    ).toBeUndefined();
    const incomplete = { proposed_at: newest, request_id: "" };
    expect(
      parsePendingEquityPage(value, { ...admin, before: incomplete }),
    ).toBeUndefined();
    expect(
      parsePendingEquityPage(bytes(page([], true)), admin),
    ).toBeUndefined();
  });

  it("supports strict extension and exact comparison of a selected summary", () => {
    const selected = summary(20);
    const detailSchema = proposalReviewSummarySchema.safeExtend({
      actor_id: proposalReviewSummarySchema.shape.proposed_by,
    });
    const detail = { ...selected, actor_id: admin.actor_id };
    expect(
      matchesProposalReviewSummary(detailSchema.parse(detail), selected),
    ).toBe(true);
    expect(
      detailSchema.safeParse({ ...detail, source: "external" }).success,
    ).toBe(false);
    expect(detailSchema.safeParse({ ...detail, unknown: null }).success).toBe(
      false,
    );
    expect(
      matchesProposalReviewSummary(
        { ...selected, batch_sha256: reviewSha },
        selected,
      ),
    ).toBe(false);
    expect(
      matchesProposalReviewSummary({ ...selected, batch_size: 4095 }, selected),
    ).toBe(false);
    expect(
      matchesProposalReviewSummary(
        { ...selected, proposer_membership_updated_at: changedVersion },
        selected,
      ),
    ).toBe(false);
  });
});

describe("Equity decision receipts", () => {
  it("matches the T22 result to the attempted confirmation and checks a known ID", () => {
    expect(
      parseEquityDecisionReceipt(bytes(decisionReceipt), intendedDecision),
    ).toEqual(decisionReceipt);
    const expectation = {
      ...intendedDecision,
      decision_id: decisionReceipt.decision_id,
    };
    expect(matchesEquityDecisionReceipt(decisionReceipt, expectation)).toBe(
      true,
    );
    expect(
      parseEquityDecisionReceipt(bytes(decisionReceipt), expectation),
    ).toEqual(decisionReceipt);
    expect(
      parseEquityDecisionReceipt(bytes(decisionReceipt), {
        ...expectation,
        decision_id: id(19),
      }),
    ).toBeUndefined();
  });

  it("recovers a historical T48 rejection only for the same attempted rejection", () => {
    const historical = {
      ...decisionReceipt,
      expected_revision: "0",
      decision: "reject",
    };
    const attempt = {
      ...intendedDecision,
      expected_revision: "0",
      decision: "reject",
    } as const;
    expect(parseEquityDecisionReceipt(bytes(historical), attempt)).toEqual(
      historical,
    );
    expect(
      parseEquityDecisionReceipt(bytes(historical), {
        ...attempt,
        decision: "approve",
      }),
    ).toBeUndefined();
    expect(
      parseEquityDecisionReceipt(bytes(decisionReceipt), {
        ...intendedDecision,
        decision: "reject",
      }),
    ).toBeUndefined();
    expect(
      parseEquityDecisionReceipt(bytes(historical), {
        ...attempt,
        expected_revision: "1",
      }),
    ).toBeUndefined();
  });

  it.each([
    ["company", { company_id: id(20) }],
    ["administrator", { actor_id: id(20) }],
    ["grant ID", { membership_id: id(20) }],
    ["grant version", { membership_updated_at: changedVersion }],
    ["request", { request_id: id(20) }],
    ["revision", { expected_revision: "9223372036854775805" }],
    ["operation", { intent: "import_ocf" }],
    ["review digest", { review_sha256: batchSha }],
    ["decision ID format", { decision_id: "truncated" }],
    ["decision timestamp", { decided_at: "infinity" }],
    ["decision presence", { decision: undefined }],
    ["unknown field", { approval: true }],
  ])("denies a substituted %s", (_case, patch) => {
    expect(
      parseEquityDecisionReceipt(
        bytes({ ...decisionReceipt, ...patch }),
        intendedDecision,
      ),
    ).toBeUndefined();
  });
});

describe("Equity metadata bytes", () => {
  it.each([
    {
      name: "queue page",
      encoded: bytes(page([summary(20)])),
      limit: equityReviewMetadataLimits.pageBytes,
      parse: (input: Uint8Array) => parsePendingEquityPage(input, admin),
    },
    {
      name: "decision receipt",
      encoded: bytes(decisionReceipt),
      limit: equityReviewMetadataLimits.receiptBytes,
      parse: (input: Uint8Array) =>
        parseEquityDecisionReceipt(input, intendedDecision),
    },
  ])(
    "bounds and decodes the whole $name before checking shape",
    ({ encoded, limit, parse }) => {
      const exact = Buffer.alloc(limit, " ");
      encoded.copy(exact);
      expect(parse(exact)).toBeDefined();
      const oversized = Buffer.concat([exact, Buffer.from(" ")]);
      // An own accessor must not bypass the real size cap.
      Object.defineProperty(oversized, "byteLength", {
        value: encoded.byteLength,
      });
      expect(parse(oversized)).toBeUndefined();
      expect(parse(encoded.subarray(0, -1))).toBeUndefined();
      expect(parse(Buffer.from([0xff]))).toBeUndefined();
      expect(parse(bytes([JSON.parse(encoded.toString())]))).toBeUndefined();
      const duplicateField = Buffer.concat([
        Buffer.from(`{"company_\\u0069d":"${admin.company_id}",`),
        encoded.subarray(1),
      ]);
      expect(parse(duplicateField)).toBeUndefined();
    },
  );
});
