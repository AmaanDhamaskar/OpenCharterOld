import { z } from "zod";
import { decodeProposalJsonBytes } from "./ocf/json-bytes.ts";
import { OCF_PACKAGE_LIMITS } from "./ocf/package-input.ts";
import { verifyProposalIdentity } from "./ocf/proposal-identity.ts";
import { isDate, isDateTime } from "./ocf/schema-formats.ts";
import {
  equityDecisionReceiptSchema,
  equityReviewDigestSchema,
  equityReviewIdentitySchema,
  equityReviewUuidSchema,
  matchesEquityDecisionReceipt,
  matchesEquityReviewIdentity,
  matchesProposalReviewSummary,
  matchesProposalTarget,
  proposalReviewSummarySchema,
} from "./review-metadata.ts";
import { validateOcfObject, type OcfObject } from "./validation.ts";

const maxEvidenceLinks = 8192;
export const evidenceLinkSchema = z.strictObject({
  transaction_id: z.string(),
  kind: z.enum(["instrument", "consent"]),
  document_id: equityReviewUuidSchema,
  document_version_id: equityReviewUuidSchema,
});
const importContextSchema = z.strictObject({
  ocf_version: z.literal("1.2.1"),
  issuer_id: z.string(),
  package_sha256: equityReviewDigestSchema,
  as_of: z.string().refine(isDate),
  generated_at: z.string().refine(isDateTime),
  comments: z.array(z.string()).optional(),
});
const proposalContentsSchema = proposalReviewSummarySchema.safeExtend({
  objects: z.array(z.unknown()).min(1).max(OCF_PACKAGE_LIMITS.objects),
  evidence: z.array(evidenceLinkSchema).max(maxEvidenceLinks),
  evidence_count: z.int().min(0).max(maxEvidenceLinks),
  import_context: importContextSchema.nullable(),
});
const pendingProposalSchema = proposalContentsSchema.safeExtend(
  equityReviewIdentitySchema.shape,
);
const approvedProposalSchema = proposalContentsSchema.safeExtend({
  approval: equityDecisionReceiptSchema.extend({
    decision: z.literal("approve"),
  }),
});
const pendingExpectationSchema = z.strictObject({
  identity: equityReviewIdentitySchema,
  summary: proposalReviewSummarySchema,
});
const approvedExpectationSchema = equityDecisionReceiptSchema
  .omit({ decision: true, decided_at: true })
  .extend({ batch_sha256: equityReviewDigestSchema });

export type PendingEquityProposalExpectation = z.infer<
  typeof pendingExpectationSchema
>;
export type ApprovedEquityProposalExpectation = z.infer<
  typeof approvedExpectationSchema
>;
type ValidatedObject = OcfObject & { id: string };
type VerifiedProposal<T> = Omit<T, "objects"> & { objects: ValidatedObject[] };
export type PendingEquityProposal = VerifiedProposal<
  z.infer<typeof pendingProposalSchema>
>;
export type ApprovedEquityProposal = VerifiedProposal<
  z.infer<typeof approvedProposalSchema>
>;

type ProposalContents = z.infer<typeof proposalContentsSchema>;
type ProposalDigests = Pick<ProposalContents, "batch_sha256" | "review_sha256">;

function allowsEvidence({ object_type: type }: OcfObject): boolean {
  // These schema-validated types belong to the pinned OCF Transactions file.
  return (
    type.startsWith("TX_") ||
    type === "CE_STAKEHOLDER_RELATIONSHIP" ||
    type === "CE_STAKEHOLDER_STATUS"
  );
}

function verifyContents(
  proposal: ProposalContents,
  expected: ProposalDigests,
): ValidatedObject[] | undefined {
  if (
    proposal.batch_size !== proposal.objects.length ||
    proposal.evidence_count !== proposal.evidence.length ||
    (proposal.intent === "import_ocf") !== (proposal.import_context !== null)
  ) {
    return;
  }

  const objectIds = new Set<string>();
  const transactionIds = new Set<string>();
  const issuerIds: string[] = [];
  const objects: ValidatedObject[] = [];
  for (const object of proposal.objects) {
    const result = validateOcfObject(object);
    if (!result.ok) return;
    const { id, object_type: type, issuer_id: issuerId } = result.value;
    if (typeof id !== "string" || id.length === 0 || objectIds.has(id)) return;
    objectIds.add(id);
    if (allowsEvidence(result.value)) transactionIds.add(id);
    if (type === "ISSUER") issuerIds.push(id);
    if (
      proposal.import_context &&
      type === "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT" &&
      issuerId !== proposal.import_context.issuer_id
    ) {
      return;
    }
    objects.push({ ...result.value, id });
  }
  if (
    proposal.import_context &&
    (issuerIds.length !== 1 ||
      issuerIds[0] !== proposal.import_context.issuer_id)
  ) {
    return;
  }

  const linked = { instrument: new Set<string>(), consent: new Set<string>() };
  for (const { transaction_id: id, kind } of proposal.evidence) {
    if (!transactionIds.has(id) || linked[kind].has(id)) return;
    linked[kind].add(id);
  }

  if (verifyReviewProposalIdentity({ ...proposal, objects }, expected).ok)
    return objects;
}

type ReviewProposalIdentity = Pick<
  PendingEquityProposal,
  | "company_id"
  | "request_id"
  | "submission_id"
  | "proposed_by"
  | "proposer_membership_id"
  | "proposer_membership_updated_at"
  | "proposed_at"
  | "intent"
  | "expected_revision"
  | "objects"
  | "evidence"
  | "import_context"
>;

export function verifyReviewProposalIdentity(
  proposal: ReviewProposalIdentity,
  expected: ProposalDigests,
) {
  return verifyProposalIdentity(
    {
      companyId: proposal.company_id,
      requestId: proposal.request_id,
      submissionId: proposal.submission_id,
      actorId: proposal.proposed_by,
      membershipId: proposal.proposer_membership_id,
      membershipUpdatedAt: proposal.proposer_membership_updated_at,
      proposedAt: proposal.proposed_at,
      intent: proposal.intent,
      expectedRevision: proposal.expected_revision,
      objects: proposal.objects,
      evidence: proposal.evidence,
      importContext: proposal.import_context,
    },
    {
      batchSha256: expected.batch_sha256,
      reviewSha256: expected.review_sha256,
    },
  );
}

/** Bind one T48 detail to the selected summary and the verified reviewer grant. */
export function parsePendingEquityProposal(
  bytes: Uint8Array,
  expected: PendingEquityProposalExpectation,
): PendingEquityProposal | undefined {
  const expectation = pendingExpectationSchema.safeParse(expected);
  if (!expectation.success) return;
  const decoded = decodeProposalJsonBytes(bytes);
  if (!decoded.ok) return;
  const parsed = pendingProposalSchema.safeParse(decoded.value);
  if (!parsed.success) return;
  const proposal = parsed.data;
  const { identity, summary } = expectation.data;
  if (
    !matchesEquityReviewIdentity(proposal, identity) ||
    !matchesProposalReviewSummary(proposal, summary)
  ) {
    return;
  }

  const objects = verifyContents(proposal, summary);
  if (objects) return { ...proposal, objects };
}

/** Bind T48 execution inputs to an exact approval and the verified admin grant. */
export function parseApprovedEquityProposal(
  bytes: Uint8Array,
  expected: ApprovedEquityProposalExpectation,
): ApprovedEquityProposal | undefined {
  const expectation = approvedExpectationSchema.safeParse(expected);
  if (!expectation.success) return;
  const decoded = decodeProposalJsonBytes(bytes);
  if (!decoded.ok) return;
  const parsed = approvedProposalSchema.safeParse(decoded.value);
  if (!parsed.success) return;
  const proposal = parsed.data;
  if (
    !matchesProposalTarget(proposal, expectation.data) ||
    !matchesEquityDecisionReceipt(proposal.approval, {
      ...expectation.data,
      decision: "approve",
    }) ||
    proposal.batch_sha256 !== expectation.data.batch_sha256
  ) {
    return;
  }

  const objects = verifyContents(proposal, expectation.data);
  if (objects) return { ...proposal, objects };
}
