import { z } from "zod";

// Match T04 proposal limits and decision 0011. The transport also checks bytes.
const maxPages = 256;
const maxPageUnits = 64 * 1024;
const maxProposals = 128;
const maxValueUnits = 512;
const pageNumber = z.int().min(1).max(maxPages);
const proposalIndex = z
  .int()
  .min(0)
  .max(maxProposals - 1);
const id = z.guid().refine((value) => value === value.toLowerCase());
const requestId = z.guid().toLowerCase();
const requestVersion = { documentId: requestId, versionId: requestId };
const responseVersion = { companyId: id, documentId: id, versionId: id };
const submissionId = z.uuidv4();
const action = z.enum(["confirm", "correct", "dismiss"]);
const createdAt = z.iso
  .datetime({ offset: true })
  .refine(
    (value) =>
      !value.startsWith("0000-") &&
      /T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/u.test(value),
  );

function boundedText(maxUnits: number) {
  return z
    .string()
    .refine(
      (text) => text.length <= maxUnits && !/[\uD800-\uDFFF]/u.test(text),
      { abort: true },
    );
}

const value = boundedText(maxValueUnits).min(1);
const proposalText = value.refine((text) => text.trim().length > 0);
const correction = value.refine((text) =>
  /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}]/u.test(text),
);

export const reviewRequestSchema = z.strictObject({
  ...requestVersion,
  page: pageNumber,
});
const decideRequest = z.strictObject({
  ...requestVersion,
  proposalIndex,
  submissionId: submissionId.toLowerCase(),
  action,
  correction: correction.exactOptional(),
});
type DecidePayload = z.infer<typeof decideRequest>;
export type DecideRequest = Omit<DecidePayload, "action" | "correction"> &
  (
    | { action: "confirm"; correction?: never }
    | { action: "correct"; correction: string }
    | { action: "dismiss"; correction?: never }
  );

/** Narrow an object parsed by defineVaultHandler's schema to its decision action. */
export function hasValidDecideAction(
  payload: DecidePayload,
): payload is DecideRequest {
  return payload.action === "correct"
    ? payload.correction !== undefined
    : !Object.hasOwn(payload, "correction");
}

export const decideRequestSchema = decideRequest.refine(hasValidDecideAction);

const source = z
  .strictObject({
    page: pageNumber,
    start: z
      .int()
      .min(0)
      .max(maxPageUnits - 1),
    end: z.int().min(1).max(maxPageUnits),
    quote: proposalText,
  })
  .refine(({ start, end, quote }) => end - start === quote.length);

const proposal = z.strictObject({
  field: z.enum([
    "party",
    "effectiveDate",
    "executionDate",
    "expirationDate",
    "renewalDate",
    "amount",
    "liabilityCap",
    "valuationCap",
    "governingLaw",
    "noticePeriod",
    "renewal",
    "termination",
    "assignment",
    "discount",
  ]),
  value: proposalText,
  source,
});

const decisionIdentity = { decisionId: id, proposalIndex, actorId: id };
const recordedDecision = z.strictObject({ ...decisionIdentity, createdAt });
const decision = z.discriminatedUnion("action", [
  recordedDecision.extend({
    action: z.literal("confirm"),
    reviewedValue: value,
  }),
  recordedDecision.extend({
    action: z.literal("correct"),
    reviewedValue: correction,
  }),
  recordedDecision.extend({
    action: z.literal("dismiss"),
    reviewedValue: z.null(),
  }),
]);

function proposalList<T extends z.ZodType>(entry: T) {
  // Reject oversized collections before visiting their entries.
  return z
    .custom<unknown[]>(
      (items) => Array.isArray(items) && items.length <= maxProposals,
    )
    .pipe(z.array(entry));
}

const reviewIdentity = {
  ...responseVersion,
  userId: id,
  page: pageNumber,
  isCurrent: z.boolean(),
};
const reviewResponse = z.strictObject({
  ...reviewIdentity,
  status: z.enum(["queued", "failed", "unavailable", "empty", "ready"]),
  hasPdf: z.boolean(),
  pageCount: pageNumber.nullable(),
  proposalCount: z.int().min(0).max(maxProposals).nullable(),
  pageText: boundedText(maxPageUnits).nullable(),
  proposals: proposalList(proposal),
  decisions: proposalList(decision),
});

type ReviewBody = z.infer<typeof reviewResponse>;
type ReadyReview = ReviewBody & {
  status: "ready";
  pageCount: number;
  proposalCount: number;
  pageText: string;
};
type NoReviewContent = { pageText: null; proposals: []; decisions: [] };
export type ReviewResponse =
  | ReadyReview
  | (ReviewBody &
      NoReviewContent & {
        status: "empty";
        pageCount: number;
        proposalCount: 0;
      })
  | (ReviewBody &
      NoReviewContent & {
        status: "queued" | "failed" | "unavailable";
        hasPdf: false;
        pageCount: null;
        proposalCount: null;
      });
type Source = z.infer<typeof source>;

function compareLocators(left: Source, right: Source) {
  return (
    left.page - right.page || left.start - right.start || left.end - right.end
  );
}

function agreesWithEarlierQuotes(proposals: ReviewProposal[], index: number) {
  const { page, start, end, quote } = proposals[index].source;
  // Locators are sorted by page and start. An earlier quote can extend past
  // the immediately preceding quote, so check every earlier span on this page.
  for (let earlier = index - 1; earlier >= 0; earlier--) {
    const previous = proposals[earlier].source;
    if (previous.page !== page) break;
    const overlapEnd = Math.min(end, previous.end);
    if (
      overlapEnd > start &&
      quote.slice(0, overlapEnd - start) !==
        previous.quote.slice(
          start - previous.start,
          overlapEnd - previous.start,
        )
    )
      return false;
  }
  return true;
}

function validProposals({ page, pageCount, pageText, proposals }: ReadyReview) {
  const seen = new Set<string>();
  return proposals.every(({ field, source }, index) => {
    const key = `${field}:${source.page}:${source.start}:${source.end}`;
    if (
      source.page > pageCount ||
      (source.page === page &&
        pageText.slice(source.start, source.end) !== source.quote) ||
      (index > 0 && compareLocators(proposals[index - 1].source, source) > 0) ||
      seen.has(key) ||
      !agreesWithEarlierQuotes(proposals, index)
    )
      return false;
    seen.add(key);
    return true;
  });
}

function validDecisions({ proposals, decisions }: ReadyReview) {
  const seen = new Set<string>();
  return decisions.every(
    ({ decisionId, proposalIndex, action, reviewedValue }, index) => {
      const original = proposals[proposalIndex];
      if (
        !original ||
        (index > 0 && decisions[index - 1].proposalIndex >= proposalIndex) ||
        seen.has(decisionId) ||
        (action === "confirm" && reviewedValue !== original.value)
      )
        return false;
      seen.add(decisionId);
      return true;
    },
  );
}

function hasReadyContent(result: ReviewBody): result is ReadyReview {
  return (
    result.status === "ready" &&
    result.pageCount !== null &&
    result.proposalCount !== null &&
    result.pageText !== null
  );
}

/** Narrow an object parsed by vaultJson's schema to its review state. */
export function hasValidReviewState(
  result: ReviewBody,
): result is ReviewResponse {
  if (result.status === "ready") {
    return (
      hasReadyContent(result) &&
      result.page <= result.pageCount &&
      (result.pageCount > 1 || result.pageText.trim().length > 0) &&
      result.proposalCount === result.proposals.length &&
      validProposals(result) &&
      validDecisions(result)
    );
  }
  if (
    result.pageText !== null ||
    result.proposals.length ||
    result.decisions.length
  )
    return false;
  if (result.status === "empty") {
    return (
      result.pageCount !== null &&
      result.page <= result.pageCount &&
      result.proposalCount === 0
    );
  }
  return (
    !result.hasPdf && result.pageCount === null && result.proposalCount === null
  );
}

export const reviewResponseSchema = reviewResponse.refine(hasValidReviewState);

export const decideResponseSchema = z.strictObject({
  ...responseVersion,
  ...decisionIdentity,
  action,
  submissionId: submissionId.refine((value) => value === value.toLowerCase()),
});

export type ReviewRequest = z.infer<typeof reviewRequestSchema>;
export type DecideResponse = z.infer<typeof decideResponseSchema>;
export type ReviewProposal = z.infer<typeof proposal>;
export type ReviewDecision = z.infer<typeof decision>;

type ReviewIdentity = Readonly<{ companyId: string; userId: string }>;

/** Bind a parsed response to a parsed request and the verified session. */
export function matchesReviewResponse(
  response: ReviewResponse,
  request: ReviewRequest,
  identity: ReviewIdentity,
): boolean {
  return (
    response.companyId === identity.companyId &&
    response.userId === identity.userId &&
    response.documentId === request.documentId &&
    response.versionId === request.versionId &&
    response.page === request.page
  );
}

/** Bind a parsed acknowledgement to a parsed request and the verified session. */
export function matchesDecideResponse(
  response: DecideResponse,
  request: DecideRequest,
  identity: ReviewIdentity,
): boolean {
  return (
    response.companyId === identity.companyId &&
    response.actorId === identity.userId &&
    response.documentId === request.documentId &&
    response.versionId === request.versionId &&
    response.proposalIndex === request.proposalIndex &&
    response.action === request.action &&
    response.submissionId === request.submissionId
  );
}
