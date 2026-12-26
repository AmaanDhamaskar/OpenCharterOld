import "server-only";

import { isDeepStrictEqual } from "node:util";
import type { ReviewResponse } from "@opencharter/core";
import { getVaultVersion } from "../../vault/listing.ts";
import {
  matchesCurrentVaultTermReviewVersion,
  readVaultTermReview,
  type VaultTermReviewTarget,
} from "../../vault/term-review.ts";
import { AgentRunError } from "../run/index.ts";
import { createAgentSupabaseTransport } from "../run/transport.ts";
import type { Run, Vault } from "./contracts.ts";

type Citation = Vault["original"][number];
type VersionState = Pick<
  ReviewResponse,
  "hasPdf" | "pageCount" | "proposalCount" | "proposals" | "decisions"
>;

export function readAgentVaultReview(
  target: VaultTermReviewTarget,
  page: unknown,
  signal: AbortSignal,
  current: { expectedBearer: string; title: string },
) {
  return readVaultTermReview(target, page, signal, {
    ...current,
    ...createAgentSupabaseTransport(),
  });
}

export async function readSelectedVersion(
  run: Run,
  { documentId, versionId }: Pick<Citation, "documentId" | "versionId">,
  bearer: string,
  signal: AbortSignal,
  { checkBeforeFetch, requestFetch } = createAgentSupabaseTransport(),
) {
  const { companyId, userId, workspace } = run;
  const selected = await getVaultVersion(
    {
      documentId,
      versionId,
      workspaceScope: workspace,
      expectedCompanyId: companyId,
    },
    {
      expectedUserId: userId,
      expectedBearer: bearer,
      signal,
      checkBeforeFetch,
      requestFetch,
    },
  );
  return selected && !selected.document.privileged ? selected : null;
}

export async function verifyVault(
  run: Run,
  vault: Vault,
  bearer: string,
  signal: AbortSignal,
) {
  const documents = new Map<string, Citation>();
  const pages = new Map<string, Citation[]>();
  for (const citation of vault.original) {
    documents.set(citation.documentId, citation);
    const key = `${citation.documentId}:${citation.versionId}:${citation.page}`;
    const group = pages.get(key);
    if (group) group.push(citation);
    else pages.set(key, [citation]);
  }
  const reviewed = new Map(
    vault.reviewed.map((term) => [term.decisionId, term]),
  );
  const versions = new Map<string, VersionState>();
  for (const citations of pages.values()) {
    const { documentId, versionId, page, title } = citations[0];
    const result = await readAgentVaultReview(
      {
        companyId: run.companyId,
        userId: run.userId,
        workspaceScope: run.workspace,
        documentId,
        versionId,
      },
      page,
      signal,
      { expectedBearer: bearer, title },
    );
    signal.throwIfAborted();
    if (!result.ok) {
      if (result.code === "unavailable") throw new AgentRunError("unavailable");
      return false;
    }
    const { review } = result;
    if (
      review.status !== "ready" ||
      !review.isCurrent ||
      citations.some(
        ({ start, end, quote }) => review.pageText.slice(start, end) !== quote,
      )
    ) {
      return false;
    }

    // Each page reports the full review state of its version.
    const { hasPdf, pageCount, proposalCount, proposals, decisions } = review;
    const state = { hasPdf, pageCount, proposalCount, proposals, decisions };
    const versionKey = `${documentId}:${versionId}`;
    const previous = versions.get(versionKey);
    if (previous && !isDeepStrictEqual(previous, state)) return false;
    versions.set(versionKey, state);

    for (const decision of decisions) {
      if (decision.action === "dismiss") continue;
      const { field, source } = proposals[decision.proposalIndex];
      if (
        source.page !== page ||
        !citations.some(
          ({ start, end }) => start <= source.start && end >= source.end,
        )
      ) {
        continue;
      }

      const term = reviewed.get(decision.decisionId);
      if (
        !term ||
        term.documentId !== documentId ||
        term.versionId !== versionId ||
        term.page !== page ||
        term.field !== field ||
        term.start !== source.start ||
        term.end !== source.end ||
        term.quote !== source.quote ||
        term.action !== decision.action ||
        term.reviewedValue !== decision.reviewedValue
      ) {
        return false;
      }
      reviewed.delete(decision.decisionId);
    }
  }

  if (reviewed.size !== 0) return false;

  // The audited reads can outlast a head or title change.
  for (const citation of documents.values()) {
    const selected = await readSelectedVersion(run, citation, bearer, signal);
    if (
      !selected ||
      !matchesCurrentVaultTermReviewVersion(selected, citation)
    ) {
      return false;
    }
  }
  return true;
}
