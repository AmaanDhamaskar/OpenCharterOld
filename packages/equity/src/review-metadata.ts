import { types } from "node:util";
import { z } from "zod";
import { decodeProposalJsonBytes } from "./ocf/json-bytes.ts";

const maxPageSize = 50;
const defaultPageSize = 25;
const maxRevision = "9223372036854775806";
const typedArrayPrototype: object = Object.getPrototypeOf(Uint8Array.prototype);

// PostgreSQL emits at most 50 small, fixed-field summaries or one receipt.
export const equityReviewMetadataLimits = Object.freeze({
  pageBytes: 48 * 1024,
  receiptBytes: 2 * 1024,
});

export const equityReviewUuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
export const equityReviewDigestSchema = z.string().regex(/^[0-9a-f]{64}$/u);
const revision = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,18})$/u, { abort: true })
  .refine((value) => value.length < maxRevision.length || value <= maxRevision);
// The RPCs emit canonical UTC timestamptz with up to six fractional digits.
export const equityReviewTimestampSchema = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{0,5}[1-9])?\+00:00$/u, {
    abort: true,
  })
  .pipe(z.iso.datetime({ offset: true }))
  .refine((value) => !value.startsWith("0000-"));
const intent = z.enum(["post_native", "import_ocf"]);
const choice = z.enum(["approve", "reject"]);

const proposalTarget = {
  company_id: equityReviewUuidSchema,
  expected_revision: revision,
  request_id: equityReviewUuidSchema,
  review_sha256: equityReviewDigestSchema,
  intent,
};
export const equityReviewIdentitySchema = z.strictObject({
  company_id: equityReviewUuidSchema,
  actor_id: equityReviewUuidSchema,
  membership_id: equityReviewUuidSchema,
  membership_updated_at: equityReviewTimestampSchema,
  expected_revision: revision,
});
export const proposalReviewSummarySchema = z
  .strictObject({
    ...proposalTarget,
    submission_id: equityReviewUuidSchema,
    proposed_by: equityReviewUuidSchema,
    proposer_membership_id: equityReviewUuidSchema,
    proposer_membership_updated_at: equityReviewTimestampSchema,
    proposed_at: equityReviewTimestampSchema,
    source: z.enum(["native", "external"]),
    batch_size: z.int().min(1).max(4096),
    batch_sha256: equityReviewDigestSchema,
  })
  .refine(({ intent, source }) =>
    intent === "post_native" ? source === "native" : source === "external",
  );
export const equityDecisionReceiptSchema = equityReviewIdentitySchema.extend({
  ...proposalTarget,
  decision_id: equityReviewUuidSchema,
  decision: choice,
  decided_at: equityReviewTimestampSchema,
});

const cursorSchema = z.strictObject({
  proposed_at: equityReviewTimestampSchema,
  request_id: equityReviewUuidSchema,
});
const pageExpectationSchema = equityReviewIdentitySchema.extend({
  limit: z.int().min(1).max(maxPageSize).default(defaultPageSize),
  before: cursorSchema.optional(),
});
const pageSchema = equityReviewIdentitySchema.extend({
  item_count: z.int().min(0).max(maxPageSize),
  has_more: z.boolean(),
  items: z.array(proposalReviewSummarySchema).max(maxPageSize),
});
const decisionExpectationSchema = equityReviewIdentitySchema.extend({
  ...proposalTarget,
  decision: choice,
  decision_id: equityReviewUuidSchema.optional(),
});

export type EquityReviewIdentity = z.infer<typeof equityReviewIdentitySchema>;
export type ProposalReviewSummary = z.infer<typeof proposalReviewSummarySchema>;
export type EquityDecisionReceipt = z.infer<typeof equityDecisionReceiptSchema>;
export type EquityReviewCursor = z.infer<typeof cursorSchema>;
export type PendingEquityPageExpectation = z.input<
  typeof pageExpectationSchema
>;
export type EquityDecisionExpectation = z.infer<
  typeof decisionExpectationSchema
>;
type PendingEquityPage = z.infer<typeof pageSchema>;
type ProposalTarget = Pick<ProposalReviewSummary, keyof typeof proposalTarget>;

export function matchesEquityReviewIdentity(
  actual: EquityReviewIdentity,
  expected: EquityReviewIdentity,
): boolean {
  return (
    actual.company_id === expected.company_id &&
    actual.actor_id === expected.actor_id &&
    actual.membership_id === expected.membership_id &&
    actual.membership_updated_at === expected.membership_updated_at &&
    actual.expected_revision === expected.expected_revision
  );
}

export function matchesProposalTarget(
  actual: ProposalTarget,
  expected: ProposalTarget,
): boolean {
  return (
    actual.company_id === expected.company_id &&
    actual.request_id === expected.request_id &&
    actual.expected_revision === expected.expected_revision &&
    actual.review_sha256 === expected.review_sha256 &&
    actual.intent === expected.intent
  );
}

export function matchesProposalReviewSummary(
  actual: ProposalReviewSummary,
  expected: ProposalReviewSummary,
): boolean {
  return (
    matchesProposalTarget(actual, expected) &&
    actual.submission_id === expected.submission_id &&
    actual.proposed_by === expected.proposed_by &&
    actual.proposer_membership_id === expected.proposer_membership_id &&
    actual.proposer_membership_updated_at ===
      expected.proposer_membership_updated_at &&
    actual.proposed_at === expected.proposed_at &&
    actual.source === expected.source &&
    actual.batch_size === expected.batch_size &&
    actual.batch_sha256 === expected.batch_sha256
  );
}

export function matchesEquityDecisionReceipt(
  actual: EquityDecisionReceipt,
  expected: EquityDecisionExpectation,
): boolean {
  return (
    matchesEquityReviewIdentity(actual, expected) &&
    matchesProposalTarget(actual, expected) &&
    actual.decision === expected.decision &&
    (expected.decision_id === undefined ||
      actual.decision_id === expected.decision_id)
  );
}

function decodeMetadata<T>(
  bytes: Uint8Array,
  maxBytes: number,
  schema: z.ZodType<T>,
): T | undefined {
  // Read the real byte length before T71 scans the input.
  if (
    !types.isUint8Array(bytes) ||
    Reflect.get(typedArrayPrototype, "byteLength", bytes) > maxBytes
  ) {
    return;
  }
  const decoded = decodeProposalJsonBytes(bytes);
  if (!decoded.ok) return;
  const parsed = schema.safeParse(decoded.value);
  return parsed.success ? parsed.data : undefined;
}

function precedesCursor(
  item: EquityReviewCursor,
  cursor: EquityReviewCursor,
): boolean {
  // Canonical UTC timestamps sort by instant, including the full fraction.
  // Fixed lowercase UUIDs then sort in the same order as PostgreSQL UUID bytes.
  return (
    item.proposed_at < cursor.proposed_at ||
    (item.proposed_at === cursor.proposed_at &&
      item.request_id < cursor.request_id)
  );
}

/** Verify one page against the exact administrator and pagination inputs. */
export function parsePendingEquityPage(
  bytes: Uint8Array,
  expected: PendingEquityPageExpectation,
):
  | { value: PendingEquityPage; nextCursor: EquityReviewCursor | null }
  | undefined {
  const expectation = pageExpectationSchema.safeParse(expected);
  if (!expectation.success) return;
  const { limit, before } = expectation.data;
  const page = decodeMetadata(
    bytes,
    equityReviewMetadataLimits.pageBytes,
    pageSchema,
  );
  if (
    !page ||
    !matchesEquityReviewIdentity(page, expectation.data) ||
    page.item_count !== page.items.length ||
    page.item_count > limit ||
    (page.has_more && page.item_count !== limit)
  ) {
    return;
  }

  const requests = new Set(before ? [before.request_id] : []);
  const submissions = new Set<string>();
  let cursor = before;
  for (const item of page.items) {
    if (
      item.company_id !== page.company_id ||
      item.expected_revision !== page.expected_revision ||
      requests.has(item.request_id) ||
      submissions.has(item.submission_id) ||
      (cursor && !precedesCursor(item, cursor))
    ) {
      return;
    }
    requests.add(item.request_id);
    submissions.add(item.submission_id);
    cursor = { proposed_at: item.proposed_at, request_id: item.request_id };
  }
  return { value: page, nextCursor: page.has_more ? (cursor ?? null) : null };
}

/** Verify a T22 or T48 receipt as historical decision metadata. */
export function parseEquityDecisionReceipt(
  bytes: Uint8Array,
  expected: EquityDecisionExpectation,
): EquityDecisionReceipt | undefined {
  const expectation = decisionExpectationSchema.safeParse(expected);
  if (!expectation.success) return;
  const receipt = decodeMetadata(
    bytes,
    equityReviewMetadataLimits.receiptBytes,
    equityDecisionReceiptSchema,
  );
  if (receipt && matchesEquityDecisionReceipt(receipt, expectation.data))
    return receipt;
}
