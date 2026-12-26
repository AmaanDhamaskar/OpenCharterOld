import "server-only";

import {
  actionInput,
  decisionInput,
  decisionReply,
  orderedBefore,
  pageInput,
  proposal,
  receipt,
  recoveryInput,
  review,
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

async function readReceipt(
  admin: Administrator,
  reviewed: Review,
  decisionId?: string,
) {
  const committed = receipt.parse(
    await admin.rpc("read_agent_action_receipt", {
      ...reference(reviewed),
      ...(decisionId && { p_decision_id: decisionId }),
    }),
  );
  const { proposal: snapshot, outcome: row } = committed;
  // Both snapshots use the same strict review schema and timestamp precision.
  if (
    JSON.stringify(snapshot) !== JSON.stringify(reviewed) ||
    row.company_id !== reviewed.company_id ||
    row.action_id !== reviewed.action_id ||
    row.review_id !== reviewed.review_id ||
    row.reviewer_id !== reviewed.reviewer_id ||
    row.reviewed_at !== reviewed.reviewed_at ||
    row.expires_at !== reviewed.expires_at ||
    (decisionId && row.decision_id !== decisionId)
  ) {
    throw new Error("unavailable");
  }
  return committed;
}

type Receipt = Awaited<ReturnType<typeof readReceipt>>;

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

function canSubmit(admin: Administrator, reviewed: Review, command: Command) {
  return (
    exactReview(admin, reviewed) &&
    (command.decision !== "edit" || !sameEvidence(reviewed, command))
  );
}

function confirmedResult(
  { outcome: row, replacement }: Receipt,
  command: Command,
) {
  if (row.decision && row.decision !== command.decision) return unavailable;
  if (
    replacement &&
    (command.decision !== "edit" || !sameEvidence(command, replacement))
  ) {
    return unavailable;
  }
  return {
    status: row.status === "edited" ? ("superseded" as const) : row.status,
    decisionId: row.decision_id,
    decidedAt: row.decided_at,
    replacementActionId: row.replacement_action_id,
    executionId: row.execution_id,
    executedAt: row.executed_at,
  };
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

type OpenedReview<T> = {
  status: "reviewed";
  review: Review;
  evidence?: T;
};

type EvidenceReader<T> = (
  controls: Administrator["evidenceControls"],
  reviewed: Review,
) => Promise<T>;

async function requirePending(admin: Administrator, reviewed: Review) {
  const { outcome } = await readReceipt(admin, reviewed);
  if (outcome.status !== "pending") throw new Error("unavailable");
}

/** Open one review and confirm its receipt around any evidence reads. */
export function reviewAgentApproval<T>(
  input: unknown,
  cancellation?: AbortSignal,
  readEvidence?: EvidenceReader<T>,
) {
  return bounded<OpenedReview<T> | typeof unavailable>(async (signal) => {
    const { companyId, actionId } = actionInput.parse(input);
    const admin = await openAdministrator(companyId, signal);
    const reviewed = review.parse(
      await admin.rpc("review_agent_action", { p_action_id: actionId }),
    );
    if (reviewed.action_id !== actionId || !exactReview(admin, reviewed)) {
      return unavailable;
    }
    await requirePending(admin, reviewed);
    const opened = { status: "reviewed", review: reviewed } as const;
    if (!readEvidence) return opened;

    const evidence = await readEvidence(admin.evidenceControls, reviewed);
    await admin.recheckSession();
    await requirePending(admin, reviewed);
    return { ...opened, evidence };
  }, cancellation);
}

/** Recheck the exact review around a read with a fresh administrator session. */
export async function withPendingAgentApproval<T>(
  snapshot: Review,
  readEvidence: (controls: Administrator["evidenceControls"]) => Promise<T>,
) {
  const result = await bounded(async (signal) => {
    const reviewed = review.parse(snapshot);
    const admin = await openAdministrator(reviewed.company_id, signal);
    if (!exactReview(admin, reviewed)) return unavailable;

    await requirePending(admin, reviewed);
    const evidence = await readEvidence(admin.evidenceControls);
    await admin.recheckSession();
    await requirePending(admin, reviewed);
    return { status: "ok", evidence } as const;
  });
  return result.status === "ok" ? result.evidence : null;
}

/** Submit one explicit decision on the exact reviewed proposal. */
export function decideAgentApproval(
  input: unknown,
  cancellation?: AbortSignal,
) {
  return bounded(async (signal) => {
    const { review: reviewed, command } = decisionInput.parse(input);
    const admin = await openAdministrator(reviewed.company_id, signal);
    if (!canSubmit(admin, reviewed, command)) return unavailable;

    // The receipt confirms the original tuple. T14 rechecks the live resources
    // under locks when deciding that review.
    const before = await readReceipt(admin, reviewed);
    if (before.outcome.status !== "pending")
      return confirmedResult(before, command);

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
      return confirmedResult(await readReceipt(admin, reviewed), command);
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

    const committed = await readReceipt(admin, reviewed, reply.decision_id);
    const { outcome: row } = committed;
    if (
      row.decision !== reply.decision ||
      row.decided_at !== reply.decided_at ||
      row.replacement_action_id !== reply.replacement_action_id
    ) {
      return unavailable;
    }
    return confirmedResult(committed, command);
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
    if (!canSubmit(admin, reviewed, command)) return unavailable;
    return confirmedResult(
      await readReceipt(admin, reviewed, decisionId),
      command,
    );
  }, cancellation);
}
