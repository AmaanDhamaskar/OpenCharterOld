import { z } from "zod";

export const vaultSearchLimits = Object.freeze({
  queryUnits: 512,
  snippetUnits: 128,
  documents: 2,
  // A page adds at most one passage beyond two per 1,024 document units.
  results: 2 * (256 + 2 * 1024),
});

const id = z.guid().refine((value) => value === value.toLowerCase());
const wellFormed = (text: string) => !/[\uD800-\uDFFF]/u.test(text);
const maxPageUnits = 64 * 1024;

export const vaultSearchRequestSchema = z.strictObject({
  query: z.string().min(1).max(vaultSearchLimits.queryUnits).refine(wellFormed),
  afterDocumentId: z.guid().toLowerCase().nullable().optional(),
});

const searchResult = z
  .strictObject({
    title: z
      .string()
      .min(1)
      .max(510)
      .refine((title) => [...title].length <= 255 && wellFormed(title)),
    source: z.strictObject({
      documentId: id,
      versionId: id,
      page: z.int().min(1).max(256),
      start: z
        .int()
        .min(0)
        .max(maxPageUnits - 1),
      end: z.int().min(1).max(maxPageUnits),
    }),
    snippet: z
      .string()
      .min(1)
      .max(vaultSearchLimits.snippetUnits)
      .refine(wellFormed),
    snippetStart: z
      .int()
      .min(0)
      .max(maxPageUnits - 1),
    score: z.number().gt(0).max(2),
  })
  .refine(
    ({ source, snippetStart, snippet }) =>
      source.end - source.start <= 2_048 &&
      source.start <= snippetStart &&
      snippetStart + snippet.length <= source.end,
  );

export type VaultSearchResult = z.infer<typeof searchResult>;
type SearchRank = Pick<VaultSearchResult, "score" | "source">;

export function compareVaultSearchResults(a: SearchRank, b: SearchRank) {
  const { source: left } = a;
  const { source: right } = b;
  return (
    b.score - a.score ||
    left.documentId.localeCompare(right.documentId, "en") ||
    left.versionId.localeCompare(right.versionId, "en") ||
    left.page - right.page ||
    left.start - right.start ||
    left.end - right.end
  );
}

export const vaultSearchResponseSchema = z
  .strictObject({
    companyId: id,
    userId: id,
    afterDocumentId: id.nullable(),
    nextAfterDocumentId: id.nullable(),
    results: z.array(searchResult).max(vaultSearchLimits.results),
  })
  .refine(({ afterDocumentId, nextAfterDocumentId, results }) => {
    if (
      afterDocumentId &&
      nextAfterDocumentId &&
      nextAfterDocumentId <= afterDocumentId
    )
      return false;

    const documents = new Map<string, VaultSearchResult>();
    const spans = new Set<string>();
    for (const [index, result] of results.entries()) {
      const {
        source: { documentId, versionId, page, start, end },
        title,
      } = result;
      const seen = documents.get(documentId);
      const span = `${documentId}:${page}:${start}:${end}`;
      if (
        (afterDocumentId && documentId <= afterDocumentId) ||
        (nextAfterDocumentId && documentId > nextAfterDocumentId) ||
        (index > 0 &&
          compareVaultSearchResults(results[index - 1], result) >= 0) ||
        spans.has(span) ||
        (seen && (seen.source.versionId !== versionId || seen.title !== title))
      ) {
        return false;
      }
      documents.set(documentId, result);
      spans.add(span);
    }
    return documents.size <= vaultSearchLimits.documents;
  });

export function matchesVaultSearchResponse(
  response: z.infer<typeof vaultSearchResponseSchema>,
  request: z.infer<typeof vaultSearchRequestSchema>,
  identity: { companyId: string; userId: string },
) {
  return (
    response.companyId === identity.companyId &&
    response.userId === identity.userId &&
    response.afterDocumentId === (request.afterDocumentId ?? null)
  );
}
