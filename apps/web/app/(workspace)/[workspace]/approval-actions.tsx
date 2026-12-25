import "server-only";

import {
  decideAgentApproval,
  listAgentApprovals,
  recoverAgentApproval,
  reviewAgentApproval,
} from "../../../lib/agent/approvals";
import type {
  Command,
  Proposal,
  Review,
} from "../../../lib/agent/approvals/contracts";
import { getObligation } from "../../../lib/compliance/operations";
import { getVaultVersion } from "../../../lib/vault/listing";
import { vaultPath } from "../../../lib/vault/paths";
import { obligationPath } from "../compliance/_obligations/model";
import {
  evidenceVersionLabel,
  readEvidenceDocuments,
  readEvidenceVersions,
} from "../compliance/_obligations/reads";
import { ApprovalInbox } from "./approval-inbox";

export type ApprovalCursor = Pick<Proposal, "proposed_at" | "action_id">;
export type ApprovalOutcome = Awaited<ReturnType<typeof recoverAgentApproval>>;
export type OpenApproval = NonNullable<Awaited<ReturnType<typeof openReview>>>;

async function stillPending(review: Review) {
  const result = await recoverAgentApproval({
    review,
    command: { decision: "approve" },
  });
  return result.status === "pending";
}

async function openReview(companyId: string, actionId: string) {
  const opened = await reviewAgentApproval({ companyId, actionId });
  if (opened.status !== "reviewed") return null;
  const { review } = opened;
  const {
    evidence_document_id: documentId,
    evidence_document_version_id: versionId,
  } = review;

  async function loadDocuments(after?: string) {
    "use server";
    if (!(await stillPending(review))) return null;
    const choices = await readEvidenceDocuments(companyId, after).catch(
      () => null,
    );
    return (await stillPending(review)) ? choices : null;
  }

  async function loadVersions(selectedDocumentId: string, before?: string) {
    "use server";
    if (!(await stillPending(review))) return null;
    const choices = await readEvidenceVersions(
      companyId,
      selectedDocumentId,
      before,
    ).catch(() => null);
    return (await stillPending(review)) ? choices : null;
  }

  async function decideAction(command: Command) {
    "use server";
    return decideAgentApproval({ review, command });
  }

  async function recoverAction(command: Command, decisionId?: string) {
    "use server";
    return recoverAgentApproval({ review, command, decisionId });
  }

  const [obligation, source] = await Promise.all([
    getObligation({ obligationId: review.obligation_id }),
    getVaultVersion({
      workspaceScope: "compliance",
      expectedCompanyId: companyId,
      documentId,
      versionId,
    }),
  ]).catch(() => [null, null] as const);
  if (
    !obligation ||
    obligation.company_id !== companyId ||
    obligation.status !== "open" ||
    obligation.revision !== review.obligation_revision ||
    !source ||
    source.document.privileged ||
    !(await stillPending(review))
  ) {
    return null;
  }

  return {
    actionId,
    reviewId: review.review_id,
    actorId: review.actor_id,
    expiresAt: review.expires_at,
    obligation: {
      title: obligation.title,
      revision: review.obligation_revision,
      href: obligationPath(review.obligation_id),
    },
    evidence: {
      documentId,
      versionId,
      label: evidenceVersionLabel(
        source.document.title,
        documentId,
        source.version.version_number,
      ),
      href: vaultPath("compliance", { documentId, versionId }),
    },
    loadDocuments,
    loadVersions,
    decideAction,
    recoverAction,
  };
}

export function AgentApprovals({ companyId }: { companyId: string }) {
  async function loadAction(before?: ApprovalCursor) {
    "use server";
    return listAgentApprovals({ companyId, before });
  }

  async function reviewAction(actionId: string) {
    "use server";
    return openReview(companyId, actionId);
  }

  return (
    <ApprovalInbox
      key={companyId}
      loadAction={loadAction}
      reviewAction={reviewAction}
    />
  );
}
