import type { ReviewProposal, ReviewResponse } from "@opencharter/core";
import { expect, it } from "vitest";
import {
  findSubmittedDecision,
  verifiedDecisionSource,
  verifiedProposalSource,
} from "./term-review-presentation";

const id = "8aced280-1d86-45a9-ae60-62496325c3c3";
const actorId = "6aced280-1d86-45a9-ae60-62496325c3c3";
const quote = "30 days";
const pageText = "🌿 Example: 30 days\nNotice: 30 days";
const start = pageText.lastIndexOf(quote);
const source = { page: 2, start, end: start + quote.length, quote };
const proposal: ReviewProposal = {
  field: "noticePeriod",
  value: quote,
  source,
};
const decision = {
  decisionId: id,
  proposalIndex: 0,
  action: "correct",
  actorId,
  createdAt: "2026-12-13T10:30:24.000019Z",
  reviewedValue: " 45 days ",
} as const;
const review = {
  companyId: id,
  userId: actorId,
  documentId: id,
  versionId: id,
  isCurrent: true,
  hasPdf: false,
  status: "ready",
  page: 2,
  pageCount: 2,
  pageText,
  proposalCount: 1,
  proposals: [proposal],
  decisions: [decision],
} satisfies ReviewResponse;

it("focuses a verified decision or proposal at its exact UTF-16 location", () => {
  expect(verifiedProposalSource(review, 0, proposal)).toBe(source);
  expect(verifiedDecisionSource(review, id)).toBe(source);
  expect(verifiedDecisionSource(review, actorId)).toBeNull();
  expect(verifiedProposalSource(review, 1, proposal)).toBeNull();
  expect(
    verifiedProposalSource({ ...review, page: 1 }, 0, proposal),
  ).toBeNull();
  expect(
    verifiedProposalSource(
      { ...review, pageText: " " + pageText },
      0,
      proposal,
    ),
  ).toBeNull();
});

it("requires the same source, field and value, even for another valid match of the same quote", () => {
  const first = pageText.indexOf(quote);
  const earlier = { ...source, start: first, end: first + quote.length };
  expect(
    verifiedProposalSource(review, 0, { ...proposal, source: earlier }),
  ).toBeNull();
  expect(
    verifiedProposalSource(review, 0, { ...proposal, field: "renewal" }),
  ).toBeNull();
  expect(
    verifiedProposalSource(review, 0, { ...proposal, value: "45 days" }),
  ).toBeNull();
});

it("recovers the exact stored outcome after an ambiguous response without assuming an acknowledgement", () => {
  const submitted = {
    proposalIndex: 0,
    action: "correct",
    correction: " 45 days ",
  } as const;
  expect(findSubmittedDecision(review, submitted)).toBe(decision);
  expect(findSubmittedDecision(review, submitted, id)).toBe(decision);
  expect(findSubmittedDecision(review, submitted, actorId)).toBeUndefined();
  expect(
    findSubmittedDecision(review, { ...submitted, correction: "45 days" }),
  ).toBeUndefined();
  expect(
    findSubmittedDecision(review, { ...submitted, proposalIndex: 1 }),
  ).toBeUndefined();
  expect(
    findSubmittedDecision(review, { proposalIndex: 0, action: "dismiss" }),
  ).toBeUndefined();
  expect(
    findSubmittedDecision({ ...review, userId: id }, submitted),
  ).toBeUndefined();
});
