import "server-only";

import {
  actionInput,
  afterProposalKey,
  decisionInput,
  decisionReply,
  orderedBefore,
  outcome,
  pageInput,
  proposal,
  proposalProjection,
  recoveryInput,
  reviewProjection,
  reviewReply,
  validProposalTimes,
  type Command,
  type Proposal,
  type Review,
} from "./contracts.ts";
import { bounded, LostApprovalReply, openAdministrator } from "./transport.ts";

type Administrator = Awaited<ReturnType<typeof openAdministrator>>;
type Cursor = Pick<Proposal, "proposed_at" | "action_id">;
const unavailable = { status: "unavailable" } as const;

async function pendingPage(
  admin: Administrator,
  limit: number,
  before?: Cursor,
) {
  const rows = proposal
    .array()
    .max(limit)
    .parse(
      await admin.rpc("list_pending_agent_actions", {
        p_limit: limit,
        ...(before && {
          p_before_proposed_at: before.proposed_at,
          p_before_action_id: before.action_id,
        }),
      }),
    );
  let previous = before;
  const seen = new Set<string>();
  for (const row of rows) {
    if (
      row.company_id !== admin.companyId ||
      !validProposalTimes(row) ||
      (previous && !orderedBefore(row, previous)) ||
      seen.has(row.action_id)
    ) {
      throw new Error("unavailable");
    }
    seen.add(row.action_id);
    previous = row;
  }
  return rows;
}

async function pendingProposal(admin: Administrator, key: Cursor) {
  const [row] = await pendingPage(admin, 1, afterProposalKey(key));
  if (row?.action_id === key.action_id && row.proposed_at === key.proposed_at)
    return row;
}

function exactReview(admin: Administrator, reviewed: Review) {
  return (
    reviewed.company_id === admin.companyId &&
    reviewed.reviewer_id === admin.actorId &&
    reviewed.reviewer_membership_id === admin.membershipId &&
    reviewed.reviewer_membership_updated_at === admin.membershipUpdatedAt &&
    validProposalTimes(reviewed) &&
    reviewed.reviewed_at >= reviewed.proposed_at &&
    reviewed.reviewed_at < reviewed.expires_at
  );
}

function reference(reviewed: Review) {
  return { p_action_id: reviewed.action_id, p_review_id: reviewed.review_id };
}

async function readOutcome(
  admin: Administrator,
  reviewed: Review,
  decisionId?: string,
) {
  const row = outcome.parse(
    await admin.rpc("read_agent_action_outcome", {
      ...reference(reviewed),
      ...(decisionId && { p_decision_id: decisionId }),
    }),
  );
  if (
    row.company_id !== admin.companyId ||
    row.action_id !== reviewed.action_id ||
    row.review_id !== reviewed.review_id ||
    row.reviewer_id !== admin.actorId ||
    row.reviewed_at !== reviewed.reviewed_at ||
    row.expires_at !== reviewed.expires_at ||
    (decisionId && row.decision_id !== decisionId)
  ) {
    throw new Error("unavailable");
  }
  return row;
}

type Outcome = Awaited<ReturnType<typeof readOutcome>>;

function result(row: Outcome) {
  return {
    status: row.status === "edited" ? ("superseded" as const) : row.status,
    decisionId: row.decision_id,
    decidedAt: row.decided_at,
    replacementActionId: row.replacement_action_id,
    executionId: row.execution_id,
    executedAt: row.executed_at,
  };
}

type Evidence = Pick<
  Proposal,
  "evidence_document_id" | "evidence_document_version_id"
>;

function sameEvidence(first: Evidence, second: Evidence) {
  return (
    first.evidence_document_id === second.evidence_document_id &&
    first.evidence_document_version_id === second.evidence_document_version_id
  );
}

async function recover(
  admin: Administrator,
  reviewed: Review,
  command: Command,
  row: Outcome,
) {
  if (row.decision && row.decision !== command.decision) return unavailable;
  if (row.status === "edited" && command.decision === "edit") {
    if (!row.replacement_action_id || !row.decided_at) return unavailable;

    // A review can receive only one decision. Its ID and choice alone cannot
    // distinguish two concurrent edit requests with different evidence.
    const replacement = await pendingProposal(admin, {
      action_id: row.replacement_action_id,
      proposed_at: row.decided_at,
    });
    if (
      !replacement ||
      !sameEvidence(command, replacement) ||
      replacement.run_id !== reviewed.run_id ||
      replacement.actor_id !== reviewed.actor_id ||
      replacement.effect !== reviewed.effect ||
      replacement.obligation_id !== reviewed.obligation_id ||
      replacement.obligation_revision !== reviewed.obligation_revision
    ) {
      return unavailable;
    }
  }
  return result(row);
}

/** Discover only eligible pending proposals in the active company. */
export function listAgentApprovals(input: unknown, cancellation?: AbortSignal) {
  return bounded(async (signal) => {
    const { companyId, limit, before } = pageInput.parse(input);
    const admin = await openAdministrator(companyId, signal);
    const actions = await pendingPage(admin, limit, before);
    const last = actions.at(-1);
    const next =
      last && actions.length === limit
        ? { proposed_at: last.proposed_at, action_id: last.action_id }
        : null;
    return { status: "ok", actions, next } as const;
  }, cancellation);
}

/** Open one review and confirm its receipt before returning its exact contents. */
export function reviewAgentApproval(
  input: unknown,
  cancellation?: AbortSignal,
) {
  return bounded(async (signal) => {
    const { companyId, actionId } = actionInput.parse(input);
    const admin = await openAdministrator(companyId, signal);
    const reply = reviewReply.parse(
      await admin.rpc("review_agent_action", { p_action_id: actionId }),
    );
    const reviewed = reviewProjection.parse(reply);
    if (reviewed.action_id !== actionId || !exactReview(admin, reviewed)) {
      return unavailable;
    }
    const row = await readOutcome(admin, reviewed);
    if (row.status !== "pending") return unavailable;
    return { status: "reviewed", review: reviewed } as const;
  }, cancellation);
}

/** Submit one explicit decision on the exact reviewed proposal. */
export function decideAgentApproval(
  input: unknown,
  cancellation?: AbortSignal,
) {
  return bounded(async (signal) => {
    const { review: reviewed, command } = decisionInput.parse(input);
    const admin = await openAdministrator(reviewed.company_id, signal);
    if (
      !exactReview(admin, reviewed) ||
      (command.decision === "edit" && sameEvidence(reviewed, command))
    ) {
      return unavailable;
    }

    const before = await readOutcome(admin, reviewed);
    if (before.status !== "pending")
      return recover(admin, reviewed, command, before);

    // Re-read this immutable tuple without creating another review. T14 uses
    // the original review ID and locks the exact current resources on write.
    const current = await pendingProposal(admin, reviewed);
    const snapshot = proposalProjection.parse(reviewed);
    if (!current || JSON.stringify(current) !== JSON.stringify(snapshot))
      return unavailable;

    const isEdit = command.decision === "edit";
    let reply;
    try {
      reply = decisionReply.parse(
        await admin.rpc("decide_agent_action", {
          ...reference(reviewed),
          p_decision: command.decision,
          ...(isEdit && {
            p_evidence_document_id: command.evidence_document_id,
            p_evidence_document_version_id:
              command.evidence_document_version_id,
          }),
        }),
      );
    } catch (error) {
      if (!(error instanceof LostApprovalReply)) throw error;
      const row = await readOutcome(admin, reviewed);
      return recover(admin, reviewed, command, row);
    }

    if (
      reply.company_id !== admin.companyId ||
      reply.action_id !== reviewed.action_id ||
      reply.review_id !== reviewed.review_id ||
      reply.decided_by !== admin.actorId ||
      reply.membership_id !== admin.membershipId ||
      reply.membership_updated_at !== admin.membershipUpdatedAt ||
      reply.decision !== command.decision ||
      reply.decided_at < reviewed.reviewed_at ||
      reply.decided_at >= reviewed.expires_at ||
      (reply.replacement_action_id !== null) !== isEdit ||
      reply.replacement_action_id === reviewed.action_id
    ) {
      return unavailable;
    }

    const row = await readOutcome(admin, reviewed, reply.decision_id);
    if (
      row.decision !== reply.decision ||
      row.decided_at !== reply.decided_at ||
      (row.replacement_action_id !== null &&
        row.replacement_action_id !== reply.replacement_action_id)
    ) {
      return unavailable;
    }
    return result(row);
  }, cancellation);
}

/** Look up the original review after uncertainty, without writing a decision. */
export function recoverAgentApproval(
  input: unknown,
  cancellation?: AbortSignal,
) {
  return bounded(async (signal) => {
    const request = recoveryInput.parse(input);
    const { review: reviewed, command, decisionId } = request;
    const admin = await openAdministrator(reviewed.company_id, signal);
    if (!exactReview(admin, reviewed)) return unavailable;
    const row = await readOutcome(admin, reviewed, decisionId);
    return recover(admin, reviewed, command, row);
  }, cancellation);
}
