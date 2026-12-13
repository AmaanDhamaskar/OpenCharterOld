import { describe, expect, it } from "vitest";
import type { ZodType } from "zod";
import {
  decideRequestSchema,
  decideResponseSchema,
  matchesDecideResponse,
  matchesReviewResponse,
  reviewRequestSchema,
  reviewResponseSchema,
  type ReviewDecision,
  type ReviewProposal,
} from "./index.ts";

function id(number: number) {
  return `00000000-0000-4000-8000-${number.toString(16).padStart(12, "0")}`;
}

function rejectChanges(schema: ZodType, valid: object, changes: object[]) {
  for (const change of changes) {
    expect(schema.safeParse({ ...valid, ...change }).success).toBe(false);
  }
}

const identity = { companyId: id(1), userId: id(2) };
const target = { documentId: id(3), versionId: id(10) };
const request = { ...target, page: 1 };
const decisionRequest = {
  ...target,
  action: "confirm" as const,
  proposalIndex: 0,
  submissionId: id(4),
};
const createdAt = "2026-12-01T02:03:04.012345+00:00";
const pageText = "📜 Purchase Amount: USD 9,007,199,254,740,993.0500";
const amountQuote = "USD 9,007,199,254,740,993.0500";
const amount: ReviewProposal = {
  field: "amount",
  value: "USD 9007199254740993.0500",
  source: {
    page: 1,
    start: pageText.indexOf(amountQuote),
    end: pageText.length,
    quote: amountQuote,
  },
};
const date: ReviewProposal = {
  field: "renewalDate",
  value: "2028-05-01",
  source: { page: 3, start: 0, end: 11, quote: "May 1, 2028" },
};
const confirm: ReviewDecision = {
  decisionId: id(5),
  proposalIndex: 0,
  action: "confirm",
  actorId: id(6),
  createdAt,
  reviewedValue: amount.value,
};
const dismiss: ReviewDecision = {
  ...confirm,
  decisionId: id(7),
  proposalIndex: 1,
  action: "dismiss",
  reviewedValue: null,
};
const ready = {
  ...identity,
  ...request,
  status: "ready" as const,
  isCurrent: false,
  hasPdf: true,
  pageCount: 3,
  proposalCount: 2,
  pageText,
  proposals: [amount, date],
  decisions: [confirm, dismiss],
};
const ack = {
  ...decisionRequest,
  companyId: identity.companyId,
  actorId: identity.userId,
  decisionId: confirm.decisionId,
};

describe("term review requests", () => {
  it("requires an exact document, version and one-based page", () => {
    expect(
      reviewRequestSchema.parse({
        ...request,
        versionId: target.versionId.toUpperCase(),
        page: 256,
      }),
    ).toEqual({ ...request, page: 256 });
    rejectChanges(reviewRequestSchema, request, [
      ...[0, 257, 1.5, "1", undefined].map((page) => ({ page })),
      { versionId: undefined },
      { documentId: "current" },
      { userId: identity.userId },
      { companyId: identity.companyId },
    ]);
  });

  it("requires an explicit action and accepts a correction only on correct", () => {
    for (const action of ["confirm", "correct", "dismiss"] as const) {
      const input = {
        ...decisionRequest,
        action,
        proposalIndex: 127,
        ...(action === "correct" ? { correction: "📜".repeat(256) } : {}),
      };
      expect(decideRequestSchema.parse(input)).toEqual(input);
      const extraFields = [
        "actorId",
        "companyId",
        "source",
        "proposal",
        "reviewedValue",
        "decisionId",
        "createdAt",
      ];
      rejectChanges(
        decideRequestSchema,
        input,
        extraFields.map((key) => ({ [key]: id(5) })),
      );
    }
    const badCorrections = [
      ["confirm", "text"],
      ["dismiss", null],
      ["dismiss", undefined],
      ["correct", undefined],
      ["correct", 12],
      ["correct", ""],
      ["correct", " \u200b\r\n"],
      ["correct", "\ud800"],
      ["correct", "\udc00"],
      ["correct", "📜".repeat(256) + "x"],
      ["accept", undefined],
    ];
    rejectChanges(decideRequestSchema, decisionRequest, [
      ...badCorrections.map(([action, correction]) => ({ action, correction })),
      ...[-1, 128, 0.5, "0", undefined].map((proposalIndex) => ({
        proposalIndex,
      })),
      { submissionId: undefined },
      { submissionId: "arbitrary-string" },
      { submissionId: "00000000-0000-1000-8000-000000000004" },
    ]);
    expect(
      decideRequestSchema.parse({
        ...decisionRequest,
        submissionId: id(10).toUpperCase(),
      }).submissionId,
    ).toBe(id(10));
  });
});

describe("term review responses", () => {
  it.each(["queued", "failed", "unavailable", "empty"])(
    "validates %s without page content",
    (status) => {
      const empty = status === "empty";
      const response = {
        ...ready,
        status,
        isCurrent: true,
        hasPdf: empty,
        pageCount: empty ? 1 : null,
        proposalCount: empty ? 0 : null,
        pageText: null,
        proposals: [],
        decisions: [],
      };
      expect(reviewResponseSchema.parse(response)).toEqual(response);
      rejectChanges(reviewResponseSchema, response, [
        { pageText: "" },
        { proposals: [amount] },
        { decisions: [confirm] },
        { pageCount: empty ? null : 1 },
        { proposalCount: empty ? 1 : 0 },
        empty ? { page: 2 } : { hasPdf: true },
      ]);
    },
  );

  it("preserves historical evidence and supports a page without proposals and a document with none", () => {
    expect(reviewResponseSchema.parse(ready)).toEqual(ready);
    const noPageProposals = { ...ready, page: 2, pageText: "" };
    expect(reviewResponseSchema.parse(noPageProposals)).toEqual(
      noPageProposals,
    );
    const noProposals = {
      ...ready,
      pageCount: 1,
      proposalCount: 0,
      proposals: [],
      decisions: [],
    };
    expect(reviewResponseSchema.parse(noProposals)).toEqual(noProposals);
    rejectChanges(reviewResponseSchema, noProposals, [{ pageText: "" }]);
  });

  it("checks exact offsets, source ordering and bounds", () => {
    const withSource = (change: Record<string, unknown>) => ({
      proposals: [{ ...amount, source: { ...amount.source, ...change } }, date],
    });
    rejectChanges(reviewResponseSchema, ready, [
      { page: 4 },
      { pageCount: 257 },
      { proposalCount: 1 },
      { pageText: null },
      {
        pageText: `${pageText.replace(amountQuote, "different")} ${amountQuote}`,
      },
      { pageText: pageText.slice(0, -1) },
      { pageText: `x${pageText}` },
      { pageText: `${pageText}\ud800` },
      { pageText: "📜".repeat(32_768) + "x" },
      { proposals: [date, amount], decisions: [] },
      { proposals: [amount, amount], decisions: [] },
      { proposals: [{ ...amount, value: 125 }, date] },
      { proposals: [{ ...amount, value: "📜".repeat(256) + "x" }, date] },
      { proposals: [{ ...amount, field: "unknown" }, date] },
      { proposals: [{ ...amount, value: "\ud800" }, date] },
      withSource({ page: 0 }),
      withSource({ page: 4 }),
      withSource({ end: 65_537 }),
      withSource({ start: -1 }),
      withSource({ start: 0.25 }),
      withSource({ end: amount.source.start }),
      withSource({ start: 0, end: 1, quote: "\ud83d" }),
      withSource({ start: 0, end: 513, quote: "x".repeat(513) }),
      withSource({ versionId: target.versionId }),
    ]);
    const tied = {
      ...ready,
      proposals: [amount, { ...amount, field: "liabilityCap" }],
      decisions: [],
    };
    expect(reviewResponseSchema.parse(tied)).toEqual(tied);
  });

  it("checks overlapping UTF-16 quotes across all cited pages", () => {
    const withSource = (
      field: ReviewProposal["field"],
      page: number,
      start: number,
      quote: string,
    ): ReviewProposal => ({
      field,
      value: "Fictional clause",
      source: { page, start, end: start + quote.length, quote },
    });
    const earlier = withSource("assignment", 2, 0, "a📜bc");
    const nested = withSource("renewal", 2, 1, "📜");
    const crossing = withSource("termination", 2, 3, "bcd");
    const touching = withSource("assignment", 2, 6, "e");
    const anotherPage = withSource("renewal", 3, 0, "unrelated");
    const sameSpan = { ...earlier, field: "termination" as const };
    const response = {
      ...ready,
      proposalCount: 7,
      proposals: [
        amount,
        earlier,
        sameSpan,
        nested,
        crossing,
        touching,
        anotherPage,
      ],
      decisions: [],
    };
    const schema = reviewResponseSchema.strict();
    expect(schema.parse(response)).toEqual(response);
    rejectChanges(schema, response, [
      // An identical locator for a different field still needs the same quote.
      {
        proposals: [
          amount,
          earlier,
          withSource("termination", 2, 0, "a📄bc"),
          nested,
          crossing,
          touching,
          anotherPage,
        ],
      },
      // Overlaps the long quote even though it only touches its predecessor.
      {
        proposals: [
          amount,
          earlier,
          sameSpan,
          nested,
          withSource("termination", 2, 3, "Xcd"),
          touching,
          anotherPage,
        ],
      },
      // The final UTF-16 unit of the common span is the disagreement.
      {
        proposals: [
          amount,
          earlier,
          sameSpan,
          nested,
          withSource("termination", 2, 3, "bXd"),
          touching,
          anotherPage,
        ],
      },
    ]);
    const finalPage = {
      ...response,
      proposalCount: 8,
      proposals: [
        ...response.proposals,
        withSource("assignment", 3, 1, "nrelated"),
      ],
    };
    expect(schema.parse(finalPage)).toEqual(finalPage);
    rejectChanges(schema, finalPage, [
      {
        proposals: [
          ...response.proposals,
          withSource("assignment", 3, 1, "Nrelated"),
        ],
      },
    ]);
  });

  it("checks decision ordering, identity, action semantics and precise UTC timestamps", () => {
    const correct = {
      ...confirm,
      action: "correct",
      reviewedValue: "USD 9007199254740994.0500",
    };
    expect(
      reviewResponseSchema.parse({ ...ready, decisions: [correct, dismiss] })
        .decisions,
    ).toEqual([correct, dismiss]);
    const badDecisions = [
      [dismiss, confirm],
      [confirm, { ...dismiss, proposalIndex: 0 }],
      [confirm, { ...dismiss, decisionId: confirm.decisionId }],
      [{ ...confirm, reviewedValue: "USD 1.00" }],
      [{ ...confirm, reviewedValue: null }],
      [{ ...dismiss, reviewedValue: "discarded" }],
      [{ ...correct, reviewedValue: null }],
      [{ ...correct, reviewedValue: "\u200b" }],
      [{ ...correct, reviewedValue: "\udc00" }],
      [{ ...correct, reviewedValue: "📜".repeat(256) + "x" }],
      [{ ...confirm, action: "pending" }],
      [{ ...confirm, proposalIndex: 2 }],
      [{ ...confirm, proposalIndex: 128 }],
      [{ ...confirm, proposal: amount }],
      [{ ...confirm, actorId: "unknown" }],
      [{ ...confirm, decisionId: id(10).toUpperCase() }],
    ];
    const badTimestamps = [
      "2026-02-29T02:03:04Z",
      "0000-12-01T02:03:04Z",
      "2026-12-01T02:03Z",
      "2026-12-01T02:03:04.1234567Z",
      "2026-12-01T02:03:04+01:00",
      "2026-12-01T02:03:04-00:00",
    ];
    rejectChanges(reviewResponseSchema, ready, [
      ...badDecisions.map((decisions) => ({ decisions })),
      ...badTimestamps.map((createdAt) => ({
        decisions: [{ ...confirm, createdAt }],
      })),
    ]);
    const utc = { ...confirm, createdAt: "2026-12-01T02:03:04Z" };
    expect(
      reviewResponseSchema.parse({ ...ready, decisions: [utc] }).decisions,
    ).toEqual([utc]);
  });

  it("keeps the maximum collections and escaped text within the transport ceiling", () => {
    const value = "\u0001".repeat(511) + "A";
    const proposals = Array.from({ length: 128 }, (_, index) => ({
      field: "party",
      value,
      source: {
        page: 256,
        start: index * 512,
        end: (index + 1) * 512,
        quote: value,
      },
    }));
    const decisions = proposals.map((_, proposalIndex) => ({
      ...confirm,
      action: "correct",
      decisionId: id(proposalIndex + 100),
      proposalIndex,
      reviewedValue: value,
    }));
    const maximum = {
      ...ready,
      page: 256,
      pageCount: 256,
      proposalCount: 128,
      pageText: value.repeat(128),
      proposals,
      decisions,
    };
    const bytes = new TextEncoder().encode(
      JSON.stringify(reviewResponseSchema.parse(maximum)),
    );
    expect(bytes.length).toBeGreaterThan(700 * 1024);
    expect(bytes.length).toBeLessThan(12 * 1024 * 1024);
    rejectChanges(reviewResponseSchema, maximum, [
      { proposalCount: 129 },
      { proposals: [...proposals, proposals[0]] },
      { decisions: [...decisions, decisions[0]] },
    ]);
  });

  it("rejects unlisted response fields, including raw errors and private material", () => {
    const reviewExtras = [
      "accessToken",
      "wrappedKey",
      "envelope",
      "pages",
      "error",
      "actorId",
    ];
    const decideExtras = [
      "correction",
      "reviewedValue",
      "source",
      "createdAt",
      "envelope",
      "userId",
    ];
    rejectChanges(
      reviewResponseSchema,
      ready,
      reviewExtras.map((field) => ({ [field]: "unexpected" })),
    );
    rejectChanges(decideResponseSchema, ack, [
      ...decideExtras.map((field) => ({ [field]: "unexpected" })),
      { submissionId: undefined },
      { submissionId: id(10).toUpperCase() },
    ]);
  });

  it("binds a review response and each acknowledgement action to the session and request", () => {
    expect(
      matchesReviewResponse(
        reviewResponseSchema.parse(ready),
        reviewRequestSchema.parse(request),
        identity,
      ),
    ).toBe(true);
    for (const change of [
      { companyId: id(11) },
      { userId: id(11) },
      { documentId: id(11) },
      { versionId: id(11) },
      { page: 2, pageText: "" },
    ]) {
      expect(
        matchesReviewResponse(
          reviewResponseSchema.parse({ ...ready, ...change }),
          request,
          identity,
        ),
      ).toBe(false);
    }
    for (const action of ["confirm", "correct", "dismiss"] as const) {
      const input = decideRequestSchema.parse(
        action === "correct"
          ? { ...decisionRequest, action, correction: "USD 5.00" }
          : { ...decisionRequest, action },
      );
      expect(
        matchesDecideResponse(
          decideResponseSchema.parse({ ...ack, action }),
          input,
          identity,
        ),
      ).toBe(true);
    }
    for (const change of [
      { companyId: id(11) },
      { actorId: id(11) },
      { documentId: id(11) },
      { versionId: id(11) },
      { proposalIndex: 1 },
      { action: "dismiss" },
      { submissionId: id(11) },
    ]) {
      expect(
        matchesDecideResponse(
          decideResponseSchema.parse({ ...ack, ...change }),
          decisionRequest,
          identity,
        ),
      ).toBe(false);
    }
  });

  it("binds different corrections of the same proposal to their own submissions", () => {
    const first = decideRequestSchema.parse({
      ...decisionRequest,
      action: "correct",
      correction: "USD 5.00",
    });
    const second = decideRequestSchema.parse({
      ...first,
      submissionId: id(8),
      correction: "USD 6.00",
    });
    const firstAck = decideResponseSchema.parse({
      ...ack,
      action: first.action,
    });
    const secondAck = decideResponseSchema.parse({
      ...firstAck,
      decisionId: id(9),
      submissionId: second.submissionId,
    });
    expect(matchesDecideResponse(firstAck, first, identity)).toBe(true);
    expect(matchesDecideResponse(firstAck, second, identity)).toBe(false);
    expect(matchesDecideResponse(secondAck, second, identity)).toBe(true);
    expect(matchesDecideResponse(secondAck, first, identity)).toBe(false);
  });
});
