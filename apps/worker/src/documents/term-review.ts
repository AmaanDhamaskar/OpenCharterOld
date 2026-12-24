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
import {
  openDocumentPayload,
  type CompanyKeyWrapper,
  type DocumentDecisionEncryptionContext,
  type WrappedCompanyKey,
} from "@opencharter/signing";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  defineVaultHandler,
  type VaultIdentity,
  type VaultResult,
} from "../vault.ts";
import { readExtractionPayloads } from "./extraction-payloads.ts";
import { createReviewRpc } from "./review-rpc.ts";
import type {
  reviewDerivativeReceipt,
  statusReceipt,
  VersionArgs,
} from "./review-rpc-schema.ts";
import type { VaultRpcError, VaultServiceRpc } from "./service-rpc.ts";
import {
  openTermDecisionPayload,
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

type Status = z.infer<typeof statusReceipt>;
type Derivative = z.infer<typeof reviewDerivativeReceipt>;
type ReviewRpc = ReturnType<typeof createReviewRpc>;
type Source = Pick<
  DocumentDecisionEncryptionContext,
  "companyId" | "documentId" | "versionId"
>;

function versionArgs({
  documentId,
  versionId,
}: Omit<Source, "companyId">): VersionArgs {
  return { p_document_id: documentId, p_version_id: versionId };
}

function matchesReadyStatus(derivative: Derivative, status: Status) {
  return (
    derivative.text_status === "text" &&
    derivative.page_count === status.page_count &&
    derivative.proposal_count === status.proposal_count
  );
}

export function createTermReviewHandlers(
  rpc: VaultServiceRpc,
  companyKeys: Pick<CompanyKeyWrapper, "unwrapCompanyKey">,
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
    status: Status,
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

  function withCompanyKey<T>(
    companyId: string,
    wrappedKey: WrappedCompanyKey,
    open: (key: Buffer) => T,
  ): T {
    const key = companyKeys.unwrapCompanyKey(companyId, wrappedKey);
    try {
      return open(key);
    } finally {
      key.fill(0);
    }
  }

  function openEvidence(
    source: Source,
    text: Derivative,
    suggestions: Derivative,
  ) {
    const open = ({ derivative, wrapped_key, encrypted_payload }: Derivative) =>
      withCompanyKey(source.companyId, wrapped_key, (key) =>
        openDocumentPayload(
          key,
          { ...source, purpose: derivative },
          encrypted_payload,
        ),
      );
    let textBytes: Buffer | undefined;
    let suggestionsBytes: Buffer | undefined;
    try {
      textBytes = open(text);
      suggestionsBytes = open(suggestions);
      return readExtractionPayloads(textBytes, suggestionsBytes, {
        page_count: text.page_count,
        proposal_count: text.proposal_count,
        text_status: text.text_status,
      });
    } finally {
      textBytes?.fill(0);
      suggestionsBytes?.fill(0);
    }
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
        const { pages, proposals } = openEvidence(
          source,
          evidence.text,
          evidence.suggestions,
        );
        const decisions = withCompanyKey(
          source.companyId,
          records.data.wrapped_key,
          (key) =>
            records.data.decisions.map((entry) => {
              const {
                decision_id: decisionId,
                proposal_index: proposalIndex,
                action,
                actor_id: actorId,
              } = entry;
              const { reviewedValue } = openTermDecisionPayload(
                key,
                {
                  ...source,
                  purpose: "decision",
                  decisionId,
                  proposalIndex,
                  action,
                  actorId,
                },
                proposals,
                entry.decision_envelope,
              );
              return {
                decisionId,
                proposalIndex,
                action,
                actorId,
                createdAt: entry.created_at,
                reviewedValue,
              };
            }),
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
      const { proposals } = openEvidence(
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
        envelope = withCompanyKey(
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
