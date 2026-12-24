import {
  decideRequestSchema,
  decideResponseSchema,
  hasValidDecideAction,
  hasValidReviewState,
  matchesDecideResponse,
  matchesReviewResponse,
  reviewRequestSchema,
  reviewResponseSchema,
  type ReviewRequest,
} from "@opencharter/core";
import type { DocumentDecisionEncryptionContext } from "@opencharter/signing";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  defineVaultHandler,
  type VaultIdentity,
  type VaultResult,
} from "../vault.ts";
import { createReviewRpc } from "./review-rpc.ts";
import {
  matchesReadyStatus,
  openReviewDecisions,
  openReviewEvidence,
  withReviewCompanyKey,
  type ReviewCompanyKeys,
  type ReviewSource,
  type ReviewStatus,
} from "./review-material.ts";
import type { VersionArgs } from "./review-rpc-schema.ts";
import type { VaultRpcError, VaultServiceRpc } from "./service-rpc.ts";
import {
  sealTermDecisionPayload,
  TermDecisionPayloadError,
} from "./term-decision-payloads.ts";

const reviewPayloadSchema = reviewRequestSchema.extend({
  currentOnly: z.literal(true).optional(),
});

const rpcFailureStatus = {
  inaccessible: 404,
  denied: 403,
  conflict: 409,
  malformed: 400,
  unavailable: 503,
} as const satisfies Record<VaultRpcError, number>;

type ReviewRpc = ReturnType<typeof createReviewRpc>;

function versionArgs({
  documentId,
  versionId,
}: Omit<ReviewSource, "companyId">): VersionArgs {
  return { p_document_id: documentId, p_version_id: versionId };
}

export function createTermReviewHandlers(
  rpc: VaultServiceRpc,
  companyKeys: ReviewCompanyKeys,
  {
    currentOnlyRpc,
    guardCurrentPage,
  }: {
    currentOnlyRpc?: VaultServiceRpc | null;
    guardCurrentPage?: (
      request: ReviewRequest,
      signal: AbortSignal,
    ) => Promise<void>;
  } = {},
) {
  const standardReview = createReviewRpc(rpc);
  const currentReview = currentOnlyRpc ? createReviewRpc(currentOnlyRpc) : null;

  async function readEvidence(
    { readReviewDerivative }: ReviewRpc,
    identity: VaultIdentity,
    version: VersionArgs,
    status: ReviewStatus,
    signal: AbortSignal,
  ) {
    const text = await readReviewDerivative(identity, version, "text", signal);
    if (!text.ok) return text;
    if (!matchesReadyStatus(text.data, status))
      return { ok: false, error: "unavailable" } as const;

    const suggestions = await readReviewDerivative(
      identity,
      version,
      "suggestions",
      signal,
    );
    if (!suggestions.ok) return suggestions;
    if (!matchesReadyStatus(suggestions.data, status))
      return { ok: false, error: "unavailable" } as const;

    return {
      ok: true,
      text: text.data,
      suggestions: suggestions.data,
    } as const;
  }

  const review = defineVaultHandler(
    reviewPayloadSchema,
    async (request, identity, signal): Promise<VaultResult> => {
      const reads = request.currentOnly ? currentReview : standardReview;
      if (!reads) return { status: 503 };
      const version = versionArgs(request);
      const result = await reads.getStatus(identity, version, signal);
      if (!result.ok) return { status: rpcFailureStatus[result.error] };

      const status = result.data;
      if (
        (request.currentOnly || guardCurrentPage) &&
        (!status.is_current || status.status !== "ready")
      ) {
        return { status: 404 };
      }
      if (status.page_count !== null && request.page > status.page_count)
        return { status: 404 };
      const source = {
        companyId: status.company_id,
        documentId: status.document_id,
        versionId: status.document_version_id,
      };
      const body = {
        ...source,
        userId: identity.userId,
        page: request.page,
        isCurrent: status.is_current,
        hasPdf: status.has_pdf,
        status: status.status,
        pageCount: status.page_count,
        proposalCount: status.proposal_count,
      };
      let content: {
        pageText: string | null;
        proposals: readonly unknown[];
        decisions: unknown[];
      } = {
        pageText: null,
        proposals: [],
        decisions: [],
      };
      if (status.status === "ready") {
        const evidence = await readEvidence(
          reads,
          identity,
          version,
          status,
          signal,
        );
        if (!evidence.ok) return { status: rpcFailureStatus[evidence.error] };
        const records = await reads.readDecisions(identity, version, signal);
        if (!records.ok) return { status: rpcFailureStatus[records.error] };

        // Recheck eligibility after the audited reads, before opening any payload.
        if (guardCurrentPage) await guardCurrentPage(request, signal);
        if (request.currentOnly) {
          const latest = await reads.getStatus(identity, version, signal);
          if (!latest.ok) return { status: rpcFailureStatus[latest.error] };
          if (!latest.data.is_current || latest.data.status !== "ready")
            return { status: 404 };
          if (
            latest.data.page_count !== status.page_count ||
            latest.data.proposal_count !== status.proposal_count ||
            latest.data.has_pdf !== status.has_pdf
          ) {
            return { status: 503 };
          }
        }
        signal.throwIfAborted();
        const { pages, proposals } = openReviewEvidence(
          companyKeys,
          source,
          evidence.text,
          evidence.suggestions,
        );
        const decisions = openReviewDecisions(
          companyKeys,
          source,
          records.data,
          proposals,
        );
        content = {
          pageText: pages[request.page - 1].text,
          proposals,
          decisions,
        };
      }

      const parsed = reviewResponseSchema.safeParse({ ...body, ...content });
      if (
        !parsed.success ||
        !hasValidReviewState(parsed.data) ||
        !matchesReviewResponse(parsed.data, request, identity)
      )
        return { status: 503 };
      return { status: 200, body: parsed.data };
    },
  );

  const decide = defineVaultHandler(
    decideRequestSchema,
    async (request, identity, signal): Promise<VaultResult> => {
      if (!hasValidDecideAction(request)) return { status: 400 };
      const version = versionArgs(request);
      const result = await standardReview.getStatus(identity, version, signal);
      if (!result.ok) return { status: rpcFailureStatus[result.error] };
      const status = result.data;
      if (
        !status.is_current ||
        status.status !== "ready" ||
        status.proposal_count === null ||
        request.proposalIndex >= status.proposal_count
      )
        return { status: 404 };

      const evidence = await readEvidence(
        standardReview,
        identity,
        version,
        status,
        signal,
      );
      if (!evidence.ok) return { status: rpcFailureStatus[evidence.error] };
      signal.throwIfAborted();

      const source = {
        companyId: identity.companyId,
        documentId: request.documentId,
        versionId: request.versionId,
      };
      const { proposals } = openReviewEvidence(
        companyKeys,
        source,
        evidence.text,
        evidence.suggestions,
      );
      const context: DocumentDecisionEncryptionContext = {
        ...source,
        purpose: "decision",
        decisionId: randomUUID(),
        proposalIndex: request.proposalIndex,
        action: request.action,
        actorId: identity.userId,
      };
      const review =
        request.action === "correct"
          ? { action: request.action, correction: request.correction }
          : { action: request.action };
      let envelope;
      try {
        envelope = withReviewCompanyKey(
          companyKeys,
          source.companyId,
          evidence.text.wrapped_key,
          (key) => sealTermDecisionPayload(key, context, proposals, review),
        );
      } catch (error) {
        if (
          request.action === "correct" &&
          error instanceof TermDecisionPayloadError
        )
          return { status: 400 };
        throw error;
      }

      signal.throwIfAborted();
      const written = await standardReview.recordDecision(
        identity,
        {
          ...version,
          p_decision_id: context.decisionId,
          p_proposal_index: context.proposalIndex,
          p_action: context.action,
          p_decision_envelope: envelope,
        },
        signal,
      );
      if (!written.ok) return { status: rpcFailureStatus[written.error] };
      const receipt = written.data;
      if (receipt.decision_id !== context.decisionId) return { status: 503 };

      const parsed = decideResponseSchema.safeParse({
        companyId: receipt.company_id,
        documentId: receipt.document_id,
        versionId: receipt.document_version_id,
        decisionId: receipt.decision_id,
        proposalIndex: receipt.proposal_index,
        action: receipt.action,
        actorId: receipt.actor_id,
        submissionId: request.submissionId,
      });
      if (
        !parsed.success ||
        !matchesDecideResponse(parsed.data, request, identity)
      )
        return { status: 503 };
      return { status: 200, body: parsed.data };
    },
  );

  return { review, decide };
}
