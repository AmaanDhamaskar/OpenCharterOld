import "server-only";

import {
  equityReviewMetadataLimits,
  parseEquityDecisionReceipt,
  parsePendingEquityPage,
  parsePendingEquityProposal,
  PROPOSAL_JSON_MAX_BYTES,
  type EquityDecisionExpectation,
  type EquityReviewIdentity,
  type ProposalReviewSummary,
} from "@opencharter/equity/server";
import { openEquityReviewAuthority } from "./review-access";
import {
  reviewDetailInput,
  reviewPageInput,
  reviewRecoveryInput,
} from "./review-input";
import {
  EquityReviewError,
  readReviewRpc,
  type ReviewRequest,
} from "./review-transport";
import { withEquityReviewRequest } from "./review-request";

export { EquityReviewError };

function rpcScope(identity: EquityReviewIdentity) {
  return {
    p_company_id: identity.company_id,
    p_membership_id: identity.membership_id,
    p_membership_updated_at: identity.membership_updated_at,
    p_expected_revision: identity.expected_revision,
  };
}

function targetScope(
  target: Pick<ProposalReviewSummary, "request_id" | "review_sha256">,
) {
  return {
    p_request_id: target.request_id,
    p_review_sha256: target.review_sha256,
  };
}

export function readPendingEquityPage(
  input: unknown,
  cancellation?: AbortSignal,
) {
  return withEquityReviewRequest(
    reviewPageInput,
    input,
    cancellation,
    async (
      { company_id, actor_id, expected_revision, limit, before, grant },
      request,
    ) => {
      const access = await openEquityReviewAuthority(
        { company_id, actor_id },
        grant,
        request,
      );
      const identity = {
        company_id,
        actor_id,
        expected_revision,
        ...access.grant,
      };
      const body = await readReviewRpc(
        access,
        "page",
        {
          ...rpcScope(identity),
          p_limit: limit,
          ...(before && {
            p_before_proposed_at: before.proposed_at,
            p_before_request_id: before.request_id,
          }),
        },
        equityReviewMetadataLimits.pageBytes,
        request,
      );
      const page = parsePendingEquityPage(body, { ...identity, limit, before });
      request.check();
      if (!page) throw new EquityReviewError("unavailable");
      await access.recheck();
      return page;
    },
  );
}

export function readPendingEquityProposal(
  input: unknown,
  cancellation?: AbortSignal,
) {
  return withEquityReviewRequest(
    reviewDetailInput,
    input,
    cancellation,
    async ({ identity, summary }, request) => {
      const access = await openEquityReviewAuthority(
        identity,
        identity,
        request,
      );
      return readBoundPendingEquityProposal(identity, summary, access, request);
    },
  );
}

export async function readBoundPendingEquityProposal(
  identity: EquityReviewIdentity,
  summary: ProposalReviewSummary,
  access: Awaited<ReturnType<typeof openEquityReviewAuthority>>,
  request: ReviewRequest,
) {
  const body = await readReviewRpc(
    access,
    "detail",
    {
      ...rpcScope(identity),
      ...targetScope(summary),
    },
    PROPOSAL_JSON_MAX_BYTES,
    request,
  );
  const proposal = parsePendingEquityProposal(body, { identity, summary });
  request.check();
  if (!proposal) throw new EquityReviewError("unavailable");
  await access.recheck();
  return proposal;
}

export async function readBoundEquityDecision(
  attempt: EquityDecisionExpectation,
  access: Awaited<ReturnType<typeof openEquityReviewAuthority>>,
  request: ReviewRequest,
) {
  access.requireLiveSession();
  const body = await readReviewRpc(
    access,
    "recovery",
    {
      ...rpcScope(attempt),
      ...targetScope(attempt),
    },
    equityReviewMetadataLimits.receiptBytes,
    request,
  );
  const receipt = parseEquityDecisionReceipt(body, attempt);
  request.check();
  if (!receipt) throw new EquityReviewError("uncertain");
  await access.recheck();
  return receipt;
}

export function recoverEquityDecision(
  input: unknown,
  cancellation?: AbortSignal,
) {
  return withEquityReviewRequest(
    reviewRecoveryInput,
    input,
    cancellation,
    async (attempt, request) => {
      const access = await openEquityReviewAuthority(attempt, attempt, request);
      try {
        const receipt = await readBoundEquityDecision(attempt, access, request);
        return { status: "historical" as const, receipt };
      } catch (error) {
        if (
          error instanceof EquityReviewError &&
          (error.code === "unauthenticated" || error.code === "forbidden")
        )
          throw error;
        throw new EquityReviewError("uncertain");
      }
    },
  );
}
