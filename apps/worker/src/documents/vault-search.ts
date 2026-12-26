import {
  vaultSearchLimits,
  vaultSearchRequestSchema,
  vaultSearchResponseSchema,
  type VaultSearchResult,
} from "@opencharter/core";
import {
  openDocumentPayload,
  type CompanyKeyWrapper,
} from "@opencharter/signing";
import { setImmediate } from "node:timers/promises";
import type { z } from "zod";
import { defineVaultHandler, type VaultResult } from "../vault.ts";
import { readExtractionText } from "./extraction-payloads.ts";
import {
  rankingLimits,
  rankingWords,
  type RankingPassage,
} from "./ranking-input.ts";
import {
  compareRankedPassages,
  rankPassages,
  type RankedPassage,
} from "./ranking.ts";
import { createReviewRpc } from "./review-rpc.ts";
import type { searchTextReceipt } from "./review-rpc-schema.ts";
import type { VaultServiceRpc } from "./service-rpc.ts";

type TextReceipt = z.infer<typeof searchTextReceipt>;
const segmenter = new Intl.Segmenter("en", { granularity: "word" });
const overlapUnits = 128;
const minimumAdvance = 1_024;

export function* pagePassages(
  page: number,
  text: string,
  receipt: TextReceipt,
  onSkipped?: () => void,
): Iterable<RankingPassage> {
  const segments = segmenter.segment(text);
  let start = 0;
  while (start < text.length) {
    const limit = start + rankingLimits.passageCodeUnits;
    const next = segments.containing(limit);
    const end = next?.index ?? text.length;
    if (end === start && next) {
      // This single segment exceeds the ranker's passage limit. Splitting it
      // would turn a fragment of a long word into a false match.
      onSkipped?.();
      start += next.segment.length;
      continue;
    }
    yield {
      documentId: receipt.document_id,
      versionId: receipt.document_version_id,
      privileged: false,
      page,
      start,
      text: text.slice(start, end),
    };
    if (end === text.length) return;

    // Keep short phrases across most seams while bounding repeated text.
    const overlap = segments.containing(end - overlapUnits);
    start =
      overlap && overlap.index - start >= minimumAdvance ? overlap.index : end;
  }
}

export function openSearchPages(
  receipt: TextReceipt,
  companyKeys: Pick<CompanyKeyWrapper, "unwrapCompanyKey">,
) {
  const key = companyKeys.unwrapCompanyKey(
    receipt.company_id,
    receipt.wrapped_key,
  );
  let bytes: Buffer | undefined;
  try {
    bytes = openDocumentPayload(
      key,
      {
        companyId: receipt.company_id,
        documentId: receipt.document_id,
        versionId: receipt.document_version_id,
        purpose: "text",
      },
      receipt.encrypted_payload,
    );
    return readExtractionText(bytes, {
      page_count: receipt.page_count,
      text_status: receipt.text_status,
    });
  } finally {
    key.fill(0);
    bytes?.fill(0);
  }
}

export function toSearchResult(
  { source, text, matches, score }: RankedPassage,
  title: string,
): VaultSearchResult {
  // Give the first lexical match some leading context. Prefer the passage
  // start for concept-only hits, which T30 locates to the whole passage.
  const match = matches[0]?.start ?? source.start;
  let start = Math.max(match - source.start - 32, 0);
  let end = Math.min(start + vaultSearchLimits.snippetUnits, text.length);
  if (/[\uDC00-\uDFFF]/u.test(text.charAt(start))) start++;
  if (/[\uD800-\uDBFF]/u.test(text.charAt(end - 1))) end--;
  return {
    title,
    source,
    snippet: text.slice(start, end),
    snippetStart: source.start + start,
    score,
  };
}

export function createVaultSearchHandler(
  rpc: VaultServiceRpc,
  companyKeys: Pick<CompanyKeyWrapper, "unwrapCompanyKey">,
) {
  const { listSearchCandidates, readSearchText } = createReviewRpc(rpc);

  return defineVaultHandler(
    vaultSearchRequestSchema,
    async (request, identity, signal): Promise<VaultResult> => {
      const { query, afterDocumentId = null } = request;
      if (rankingWords(query).next().done) return { status: 400 };

      const candidates = await listSearchCandidates(
        identity,
        {
          p_after_document_id: afterDocumentId,
          p_limit: vaultSearchLimits.documents,
        },
        signal,
      );
      if (!candidates.ok)
        return { status: candidates.error === "denied" ? 403 : 503 };

      const results: VaultSearchResult[] = [];
      const titles = new Map<string, string>();
      let batch: RankingPassage[] = [];
      async function rankBatch() {
        if (batch.length === 0) return true;
        await setImmediate(undefined, { signal });
        const ranked = await rankPassages(query, batch);
        if (ranked.status !== "ok") return false;
        for (const result of ranked.results) {
          const title = titles.get(result.source.documentId);
          if (title === undefined) return false;
          results.push(toSearchResult(result, title));
        }
        batch = [];
        return true;
      }

      for (const { document_id, document_version_id } of candidates.data
        .items) {
        signal.throwIfAborted();
        const text = await readSearchText(
          identity,
          { p_document_id: document_id, p_version_id: document_version_id },
          signal,
        );
        if (!text.ok) {
          if (text.error === "inaccessible") continue;
          return { status: text.error === "denied" ? 403 : 503 };
        }
        signal.throwIfAborted();
        titles.set(document_id, text.data.title);

        for (const page of openSearchPages(text.data, companyKeys)) {
          for (const passage of pagePassages(page.page, page.text, text.data)) {
            batch.push(passage);
            if (
              batch.length === rankingLimits.passagesPerBatch &&
              !(await rankBatch())
            )
              return { status: 503 };
          }
        }
      }
      if (!(await rankBatch())) return { status: 503 };
      signal.throwIfAborted();

      const body = vaultSearchResponseSchema.safeParse({
        companyId: identity.companyId,
        userId: identity.userId,
        afterDocumentId,
        nextAfterDocumentId: candidates.data.next_after_document_id,
        results: results.sort(compareRankedPassages),
      });
      return body.success ? { status: 200, body: body.data } : { status: 503 };
    },
  );
}
