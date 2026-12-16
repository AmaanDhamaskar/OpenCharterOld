import {
  reviewRequestSchema,
  vaultSearchLimits,
  vaultSearchRequestSchema,
  vaultSearchResponseSchema,
  type AgentRunGrant,
  type ReviewRequest,
  type VaultSearchResult,
} from "@opencharter/core";
import type { CompanyKeyWrapper } from "@opencharter/signing";
import { setImmediate } from "node:timers/promises";
import type { VaultAnswerReaders } from "../../../../../../packages/agent/src/skills/vault/answer.ts";
import {
  rankingLimits,
  rankingWords,
  type RankingPassage,
} from "../../../documents/ranking-input.ts";
import {
  compareRankedPassages,
  rankPassages,
} from "../../../documents/ranking.ts";
import { createReviewRpc } from "../../../documents/review-rpc.ts";
import { createVaultServiceRpc } from "../../../documents/service-rpc.ts";
import { createTermReviewHandlers } from "../../../documents/term-review.ts";
import {
  openSearchPages,
  pagePassages,
  toSearchResult,
} from "../../../documents/vault-search.ts";
import { createVaultSelection } from "../vault-selection/index.ts";

function unavailable() {
  return new Error("Vault evidence is unavailable.");
}

/** Bind each audited read to the original interactive grant and actor session. */
export function createVaultAnswerReaders(
  env: NodeJS.ProcessEnv,
  grant: AgentRunGrant,
  accessToken: string,
  companyKeys: Pick<CompanyKeyWrapper, "unwrapCompanyKey">,
): VaultAnswerReaders | null {
  const selection = createVaultSelection(env, grant, accessToken);
  const rpc = createVaultServiceRpc(env);
  if (!selection || !rpc) return null;
  const { readSearchText } = createReviewRpc(rpc);
  const identity = Object.freeze({
    companyId: grant.companyId,
    userId: grant.userId,
    accessToken,
  });

  return {
    checkAccess: selection.checkAccess,
    async readPage(scope, input, signal) {
      try {
        const page = reviewRequestSchema.parse(input);
        const before = await selection.checkAccess(scope, [page], signal);
        const { review } = createTermReviewHandlers(
          rpc,
          companyKeys,
          async (target, signal) => {
            await selection.checkAccess(before.scope, [target], signal);
          },
        );
        const result = await review(page, identity, signal);
        if (result.status !== 200) throw unavailable();

        const after = await selection.checkAccess(before.scope, [page], signal);
        signal.throwIfAborted();
        const [{ workspace, privileged, sealed }] = after.sources;
        return {
          scope: after.scope,
          workspace,
          privileged,
          sealed,
          review: result.body,
        };
      } catch {
        throw unavailable();
      }
    },
    async search(scope, query, budget, signal) {
      try {
        if (
          budget.documents !== vaultSearchLimits.documents ||
          budget.hits !== 8 ||
          !vaultSearchRequestSchema.safeParse({ query }).success ||
          rankingWords(query).next().done
        ) {
          throw unavailable();
        }

        const selected = await selection.selectCandidates(scope, null, signal);
        let partial = selected.partial;
        const results: VaultSearchResult[] = [];
        const scanned: ReviewRequest[] = [];
        for (const candidate of selected.candidates) {
          const { documentId, versionId, pageCount } = candidate;
          const source = { documentId, versionId };
          const before = await selection.checkVersion(
            selected.scope,
            source,
            signal,
          );
          if (before.pageCount !== pageCount) throw unavailable();
          // A successful, exact receipt is released only after its audit write.
          const text = await readSearchText(
            identity,
            { p_document_id: documentId, p_version_id: versionId },
            signal,
          );
          if (!text.ok || text.data.page_count !== pageCount)
            throw unavailable();
          const receipt = text.data;
          const audited = await selection.checkVersion(
            selected.scope,
            source,
            signal,
          );
          if (audited.pageCount !== pageCount) throw unavailable();
          signal.throwIfAborted();

          let batch: RankingPassage[] = [];
          async function rankBatch() {
            if (!batch.length) return;
            await setImmediate(undefined, { signal });
            const ranked = await rankPassages(query, batch);
            if (ranked.status !== "ok") throw unavailable();
            for (const passage of ranked.results) {
              results.push(toSearchResult(passage, receipt.title));
            }
            results.sort(compareRankedPassages);
            if (results.length > budget.hits) {
              partial = true;
              results.length = budget.hits;
            }
            batch = [];
          }

          const markSkipped = () => {
            partial = true;
          };
          for (const page of openSearchPages(receipt, companyKeys)) {
            for (const passage of pagePassages(
              page.page,
              page.text,
              receipt,
              markSkipped,
            )) {
              batch.push(passage);
              if (batch.length === rankingLimits.passagesPerBatch)
                await rankBatch();
            }
          }
          await rankBatch();
          scanned.push({ ...source, page: pageCount });
        }

        const window = vaultSearchResponseSchema.parse({
          companyId: identity.companyId,
          userId: identity.userId,
          afterDocumentId: selected.afterDocumentId,
          nextAfterDocumentId: selected.nextAfterDocumentId,
          results,
        });
        await selection.checkAccess(selected.scope, scanned, signal);
        signal.throwIfAborted();
        return { scope: selected.scope, query, partial, window };
      } catch {
        throw unavailable();
      }
    },
  };
}
