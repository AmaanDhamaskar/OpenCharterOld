import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import { readBoundEquityLedgerSnapshot } from "@opencharter/core/server/equity-ledger";
import {
  decodeProposalJsonBytes,
  equityReviewMetadataLimits,
  parsePendingEquityPage,
  previewEquityPosting,
  type EquityReviewIdentity,
} from "@opencharter/equity/server";
import { EquityLedgerReadError, openEquityLedgerSession } from "./ledger-read";
import { readScenarioJson } from "./private-scenario-transport";
import { openEquityReviewAuthority } from "./review-access";
import { reviewDetailInput, reviewPageInput } from "./review-input";
import { readBoundPendingEquityProposal } from "./review-reads";
import { withEquityReviewRequest } from "./review-request";
import {
  EquityReviewError,
  readReviewRpc,
  type ReviewRequest,
} from "./review-transport";
import { comparableTimestamp, shareGrant } from "./scenario-share-input";

export { EquityReviewError };

type ReviewAccess = Awaited<ReturnType<typeof openEquityReviewAuthority>>;

// Match the worker's fixed-width native export capacity dates. T69 derives
// the actual comparison date from the proposed and posted objects.
const capacityDates = {
  as_of: "2000-01-01",
  generated_at: "2000-01-01T00:00:00Z",
};

function ledgerFailure(error: unknown): never {
  if (error instanceof EquityLedgerReadError)
    throw new EquityReviewError(error.code);
  throw new EquityReviewError("unavailable");
}

async function requireWorkspaceGrant(
  access: ReviewAccess,
  identity: EquityReviewIdentity,
  request: ReviewRequest,
) {
  const parsed = shareGrant.safeParse(
    await readScenarioJson(
      access,
      {
        kind: "read_equity_workspace_grant",
        byteLimit: 2 * 1024,
        body: JSON.stringify({
          p_company_id: identity.company_id,
          p_actor_id: identity.actor_id,
          p_membership_id: identity.membership_id,
          p_membership_updated_at: identity.membership_updated_at,
        }),
      },
      { signal: request.signal, checkActive: access.requireLiveSession },
    ).catch(ledgerFailure),
  );
  access.requireLiveSession();
  if (!parsed.success) throw new EquityReviewError("unavailable");
  const grant = parsed.data;
  if (
    grant.company_id !== identity.company_id ||
    grant.user_id !== identity.actor_id ||
    grant.id !== identity.membership_id ||
    comparableTimestamp(grant.updated_at) !==
      comparableTimestamp(identity.membership_updated_at) ||
    !getEquityPermissions({
      role: grant.role,
      workspace_scopes: grant.workspace_scopes,
    }).canApproveLedgerChange
  )
    throw new EquityReviewError("forbidden");
  return grant;
}

/** Read one pending page at an exact revision supplied by trusted server code. */
export function readPostingReviewPage(
  input: unknown,
  cancellation?: AbortSignal,
) {
  return withEquityReviewRequest(
    reviewPageInput,
    input,
    cancellation,
    async (
      { company_id, actor_id, expected_revision, grant, limit, before },
      request,
    ) => {
      const access = await openEquityReviewAuthority(
        { company_id, actor_id },
        grant,
        request,
      );
      const identity = Object.freeze({
        company_id,
        actor_id,
        expected_revision,
        ...access.grant,
      });
      await requireWorkspaceGrant(access, identity, request);
      const bytes = await readReviewRpc(
        access,
        "page",
        {
          p_company_id: company_id,
          p_membership_id: identity.membership_id,
          p_membership_updated_at: identity.membership_updated_at,
          p_expected_revision: expected_revision,
          p_limit: limit,
          ...(before && {
            p_before_proposed_at: before.proposed_at,
            p_before_request_id: before.request_id,
          }),
        },
        equityReviewMetadataLimits.pageBytes,
        request,
      );
      const page = parsePendingEquityPage(bytes, {
        ...identity,
        limit,
        before,
      });
      request.check();
      if (!page) throw new EquityReviewError("unavailable");
      await access.recheck();
      await requireWorkspaceGrant(access, identity, request);
      return {
        identity,
        summaries: Object.freeze(
          page.value.items.map((summary) => Object.freeze(summary)),
        ),
        nextCursor: page.nextCursor && Object.freeze(page.nextCursor),
      };
    },
  );
}

/** Resolve verified review material and the exact input for T78 confirmation. */
export function readPostingReviewPreview(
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
      const grant = await requireWorkspaceGrant(access, identity, request);
      const proposal = await readBoundPendingEquityProposal(
        identity,
        summary,
        access,
        request,
      );
      const snapshot = await readBoundEquityLedgerSnapshot(
        {
          mode: "continuation",
          selection: {
            companyId: identity.company_id,
            userId: identity.actor_id,
            membershipId: identity.membership_id,
            membershipUpdatedAt: identity.membership_updated_at,
            role: grant.role,
            workspaceScopes: grant.workspace_scopes,
            revision: identity.expected_revision,
          },
        },
        async (...args) => {
          const session = await openEquityLedgerSession(...args);
          if (
            session.bearer !== access.bearer ||
            session.expiry !== access.expiry
          )
            throw new EquityLedgerReadError("unauthenticated");
          return session;
        },
        ({ snapshot, postedEvidence }) => {
          if (!postedEvidence) throw new EquityLedgerReadError("unavailable");
          return { ...snapshot, postedEvidence };
        },
        request.signal,
        decodeProposalJsonBytes,
      ).catch(ledgerFailure);
      access.requireLiveSession();
      const result = previewEquityPosting(
        snapshot,
        { stage: "review", proposal },
        capacityDates,
      );
      access.requireLiveSession();
      if (!result.ok) throw new EquityReviewError("unavailable");

      // The pending RPC checks the head and pending state together. T67
      // verifies both digests and the live caller again before returning.
      await readBoundPendingEquityProposal(identity, summary, access, request);
      await requireWorkspaceGrant(access, identity, request);

      const {
        expectedRevision,
        revision,
        asOf,
        priorAsOf,
        source,
        objects,
        importContext,
        addedObjectIds,
        transactionIds,
        evidence,
        effects,
        checks,
        financings,
      } = result.value;
      return {
        confirmation: Object.freeze({
          identity: Object.freeze(identity),
          summary: Object.freeze(summary),
        }),
        display: {
          expectedRevision,
          revision,
          asOf,
          priorAsOf,
          source,
          proposedBy: proposal.proposed_by,
          proposedAt: proposal.proposed_at,
          intent: proposal.intent,
          objects: objects.slice(snapshot.objects.length),
          importContext,
          addedObjectIds,
          transactionIds,
          evidence,
          effects,
          checks,
          financings,
        },
      };
    },
  );
}
