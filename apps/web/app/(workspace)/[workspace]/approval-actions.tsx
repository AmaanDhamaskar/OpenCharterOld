import "server-only";

import {
  decideAgentApproval,
  listAgentApprovals,
  recoverAgentApproval,
  reviewAgentApproval,
  withPendingAgentApproval,
} from "../../../lib/agent/approvals/index.ts";
import type {
  Command,
  Proposal,
  Review,
} from "../../../lib/agent/approvals/contracts.ts";
import type { ComplianceReadControls } from "../../../lib/compliance/access.ts";
import { getObligation } from "../../../lib/compliance/operations.ts";
import { getVaultVersion } from "../../../lib/vault/listing.ts";
import { vaultPath } from "../../../lib/vault/paths.ts";
import { obligationPath } from "../compliance/_obligations/model.ts";
import {
  evidenceVersionLabel,
  readEvidenceDocuments,
  readEvidenceVersions,
  vaultReadControls,
} from "../compliance/_obligations/reads.ts";
import { ApprovalInbox } from "./approval-inbox";

export type ApprovalCursor = Pick<Proposal, "proposed_at" | "action_id">;
export type ApprovalOutcome = Awaited<ReturnType<typeof recoverAgentApproval>>;
export type OpenApproval = NonNullable<Awaited<ReturnType<typeof openReview>>>;

async function readReviewEvidence(
  controls: ComplianceReadControls,
  review: Review,
) {
  const {
    company_id: companyId,
    evidence_document_id: documentId,
    evidence_document_version_id: versionId,
  } = review;
  const [obligation, source] = await Promise.all([
    getObligation({ obligationId: review.obligation_id }, controls),
    getVaultVersion(
      {
        workspaceScope: "compliance",
        expectedCompanyId: companyId,
        documentId,
        versionId,
      },
      vaultReadControls(controls),
    ),
  ]);
  if (
    !obligation ||
    obligation.company_id !== companyId ||
    obligation.status !== "open" ||
    obligation.revision !== review.obligation_revision ||
    !source ||
    source.document.privileged
  ) {
    return null;
  }
  return {
    title: obligation.title,
    label: evidenceVersionLabel(
      source.document.title,
      documentId,
      source.version.version_number,
    ),
  };
}

async function openReview(companyId: string, actionId: string) {
  const opened = await reviewAgentApproval(
    { companyId, actionId },
    undefined,
    readReviewEvidence,
  );
  if (opened.status !== "reviewed" || !opened.evidence) return null;
  const { review, evidence } = opened;
  const {
    evidence_document_id: documentId,
    evidence_document_version_id: versionId,
  } = review;

  async function loadDocuments(after?: string) {
    "use server";
    return withPendingAgentApproval(review, (controls) =>
      readEvidenceDocuments(review.company_id, after, controls),
    );
  }

  async function loadVersions(selectedDocumentId: string, before?: string) {
    "use server";
    return withPendingAgentApproval(review, (controls) =>
      readEvidenceVersions(
        review.company_id,
        selectedDocumentId,
        before,
        controls,
      ),
    );
  }

  async function decideAction(command: Command) {
    "use server";
    return decideAgentApproval({ review, command });
  }

  async function recoverAction(command: Command, decisionId?: string) {
    "use server";
    return recoverAgentApproval({ review, command, decisionId });
  }

  return {
    actionId,
    reviewId: review.review_id,
    actorId: review.actor_id,
    expiresAt: review.expires_at,
    obligation: {
      title: evidence.title,
      revision: review.obligation_revision,
      href: obligationPath(review.obligation_id),
    },
    evidence: {
      documentId,
      versionId,
      label: evidence.label,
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
