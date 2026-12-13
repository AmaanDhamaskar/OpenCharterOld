import type { VaultIdentity } from "../vault.ts";
import {
  decisionsReceipt,
  decisionWriteReceipt,
  reviewDerivativeReceipt,
  searchCandidatesReceipt,
  searchTextReceipt,
  statusReceipt,
  type RecordDecisionArgs,
  type ReviewDerivative,
  type SearchCandidatesArgs,
  type VersionArgs,
} from "./review-rpc-schema.ts";
import type { VaultServiceRpc } from "./service-rpc.ts";

type VerifiedIdentity = Pick<VaultIdentity, "companyId" | "userId">;
type VersionIdentity = {
  company_id: string;
  document_id: string;
  document_version_id: string;
};

function verifiedScope({ companyId, userId }: VerifiedIdentity) {
  return { companyId, userId };
}

function matchesVersion(
  receipt: VersionIdentity,
  identity: VerifiedIdentity,
  args: VersionArgs,
) {
  return (
    receipt.company_id === identity.companyId.toLowerCase() &&
    receipt.document_id === args.p_document_id.toLowerCase() &&
    receipt.document_version_id === args.p_version_id.toLowerCase()
  );
}

export function createReviewRpc(rpc: VaultServiceRpc) {
  return {
    getStatus(
      identity: VerifiedIdentity,
      source: VersionArgs,
      signal: AbortSignal,
    ) {
      const scope = verifiedScope(identity);
      const args = { ...source };
      return rpc(
        scope,
        { procedure: "get_document_extraction_status", args },
        statusReceipt.refine((receipt) => matchesVersion(receipt, scope, args)),
        signal,
      );
    },

    readReviewDerivative(
      identity: VerifiedIdentity,
      source: VersionArgs,
      derivative: ReviewDerivative,
      signal: AbortSignal,
    ) {
      const scope = verifiedScope(identity);
      const args = {
        ...source,
        p_purpose: "review",
        p_derivative: derivative,
      } as const;
      return rpc(
        scope,
        { procedure: "read_document_extraction_derivative", args },
        reviewDerivativeReceipt.refine(
          (receipt) =>
            receipt.derivative === derivative &&
            matchesVersion(receipt, scope, args),
        ),
        signal,
      );
    },

    readDecisions(
      identity: VerifiedIdentity,
      source: VersionArgs,
      signal: AbortSignal,
    ) {
      const scope = verifiedScope(identity);
      const args = { ...source };
      return rpc(
        scope,
        { procedure: "read_document_term_decisions", args },
        decisionsReceipt.refine((receipt) =>
          matchesVersion(receipt, scope, args),
        ),
        signal,
      );
    },

    listSearchCandidates(
      identity: VerifiedIdentity,
      page: SearchCandidatesArgs,
      signal: AbortSignal,
    ) {
      const scope = verifiedScope(identity);
      const args = { ...page };
      return rpc(
        scope,
        { procedure: "list_document_search_candidates", args },
        searchCandidatesReceipt.refine((receipt) => {
          const { items, next_after_document_id: next } = receipt;
          const first = items[0];
          const after = args.p_after_document_id;
          return (
            receipt.company_id === scope.companyId.toLowerCase() &&
            items.length <= args.p_limit &&
            (after === null ||
              !first ||
              first.document_id > after.toLowerCase()) &&
            (next === null ||
              (items.length === args.p_limit &&
                next === items.at(-1)?.document_id))
          );
        }),
        signal,
      );
    },

    readSearchText(
      identity: VerifiedIdentity,
      source: VersionArgs,
      signal: AbortSignal,
    ) {
      const scope = verifiedScope(identity);
      const args = {
        ...source,
        p_purpose: "search",
        p_derivative: "text",
      } as const;
      return rpc(
        scope,
        { procedure: "read_document_extraction_derivative", args },
        searchTextReceipt.refine((receipt) =>
          matchesVersion(receipt, scope, args),
        ),
        signal,
      );
    },

    recordDecision(
      identity: VerifiedIdentity,
      decision: RecordDecisionArgs,
      signal: AbortSignal,
    ) {
      const scope = verifiedScope(identity);
      const args = { ...decision };
      return rpc(
        scope,
        { procedure: "record_document_term_decision", args },
        decisionWriteReceipt.refine(
          (receipt) =>
            matchesVersion(receipt, scope, args) &&
            receipt.actor_id === scope.userId.toLowerCase() &&
            receipt.decision_id === args.p_decision_id.toLowerCase() &&
            receipt.proposal_index === args.p_proposal_index &&
            receipt.action === args.p_action,
        ),
        signal,
      );
    },
  };
}
