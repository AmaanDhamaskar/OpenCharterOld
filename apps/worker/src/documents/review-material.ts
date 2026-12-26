import {
  openDocumentPayload,
  type CompanyKeyWrapper,
  type DocumentDecisionEncryptionContext,
  type WrappedCompanyKey,
} from "@opencharter/signing";
import type { z } from "zod";
import { readExtractionPayloads } from "./extraction-payloads.ts";
import type {
  decisionsReceipt,
  reviewDerivativeReceipt,
  statusReceipt,
} from "./review-rpc-schema.ts";
import { openTermDecisionPayload } from "./term-decision-payloads.ts";

export type ReviewStatus = z.infer<typeof statusReceipt>;
export type ReviewDerivativeReceipt = z.infer<typeof reviewDerivativeReceipt>;
type Decisions = z.infer<typeof decisionsReceipt>;
export type ReviewSource = Pick<
  DocumentDecisionEncryptionContext,
  "companyId" | "documentId" | "versionId"
>;
export type ReviewCompanyKeys = Pick<CompanyKeyWrapper, "unwrapCompanyKey">;

export function matchesReadyStatus(
  derivative: ReviewDerivativeReceipt,
  status: ReviewStatus,
) {
  return (
    derivative.text_status === "text" &&
    derivative.page_count === status.page_count &&
    derivative.proposal_count === status.proposal_count
  );
}

export function withReviewCompanyKey<T>(
  companyKeys: ReviewCompanyKeys,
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

export function openReviewEvidence(
  companyKeys: ReviewCompanyKeys,
  source: ReviewSource,
  text: ReviewDerivativeReceipt,
  suggestions: ReviewDerivativeReceipt,
) {
  const open = ({
    derivative,
    wrapped_key,
    encrypted_payload,
  }: ReviewDerivativeReceipt) =>
    withReviewCompanyKey(companyKeys, source.companyId, wrapped_key, (key) =>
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

export function openReviewDecisions(
  companyKeys: ReviewCompanyKeys,
  source: ReviewSource,
  records: Decisions,
  proposals: ReturnType<typeof openReviewEvidence>["proposals"],
) {
  return withReviewCompanyKey(
    companyKeys,
    source.companyId,
    records.wrapped_key,
    (key) =>
      records.decisions.map((entry) => {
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
}
