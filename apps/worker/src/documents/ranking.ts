// SPDX-License-Identifier: AGPL-3.0-or-later

import { offlineRankingEmbedding, unitVector } from "./ranking-embedding.ts";
import type { RankingEmbeddingAdapter } from "./ranking-embedding.ts";
import {
  isWellFormedText,
  rankingLimits,
  rankingWords,
  readPassageBatch,
} from "./ranking-input.ts";
import type {
  PassageSource,
  RankingPassage,
  TextRange,
} from "./ranking-input.ts";

const minimumSemanticScore = 0.5;

export type RankedPassage = Readonly<{
  source: PassageSource;
  text: string;
  matches: readonly TextRange[];
  lexicalScore: number;
  semanticScore: number;
  score: number;
}>;

type RankingFailure =
  | "invalid-query"
  | "invalid-passage"
  | "passage-limit"
  | "batch-limit"
  | "invalid-adapter"
  | "embedding-failed"
  | "invalid-embedding";
export type RankingOutcome =
  | { status: "ok"; results: readonly RankedPassage[] }
  | { status: RankingFailure };

export function compareRankedPassages(
  a: RankedPassage,
  b: RankedPassage,
): number {
  const left = a.source;
  const right = b.source;
  return (
    b.score - a.score ||
    left.documentId.localeCompare(right.documentId, "en") ||
    left.versionId.localeCompare(right.versionId, "en") ||
    left.page - right.page ||
    left.start - right.start ||
    left.end - right.end
  );
}

export async function rankPassages(
  query: string,
  batch: readonly RankingPassage[],
  adapter: RankingEmbeddingAdapter = offlineRankingEmbedding,
): Promise<RankingOutcome> {
  if (
    typeof query !== "string" ||
    query.length > rankingLimits.queryCodeUnits ||
    !isWellFormedText(query)
  ) {
    return { status: "invalid-query" };
  }
  const terms = new Set(Array.from(rankingWords(query), (word) => word.key));
  if (terms.size === 0) return { status: "invalid-query" };

  const passages = readPassageBatch(batch);
  if (typeof passages === "string") return { status: passages };
  if (passages.length === 0) return { status: "ok", results: [] };

  let dimensions: number;
  let embed: RankingEmbeddingAdapter["embed"];
  try {
    ({ dimensions, embed } = adapter);
  } catch {
    return { status: "invalid-adapter" };
  }
  if (
    !Number.isInteger(dimensions) ||
    dimensions < 1 ||
    dimensions > rankingLimits.embeddingDimensions ||
    typeof embed !== "function"
  ) {
    return { status: "invalid-adapter" };
  }

  // Allow for rounding in both vector normalizations and the dot product's sum.
  const roundingMargin = Number.EPSILON * (dimensions + 2);
  const results: RankedPassage[] = [];
  try {
    const queryVector = unitVector(
      await embed.call(adapter, query),
      dimensions,
    );
    if (!queryVector) return { status: "invalid-embedding" };
    const useSemantic = queryVector.some((value) => value !== 0);
    for (const { source, text } of passages) {
      const matches: TextRange[] = [];
      const matchedTerms = new Set<string>();
      for (const word of rankingWords(text)) {
        if (!terms.has(word.key)) continue;
        matchedTerms.add(word.key);
        const start = source.start + word.index;
        matches.push({ start, end: start + word.length });
      }
      const lexicalScore = matchedTerms.size / terms.size;
      let semanticScore = 0;
      if (useSemantic) {
        const vector = unitVector(await embed.call(adapter, text), dimensions);
        if (!vector) return { status: "invalid-embedding" };
        const cosine = vector.reduce(
          (sum, value, i) => sum + value * queryVector[i],
          0,
        );
        if (cosine >= minimumSemanticScore - roundingMargin) {
          semanticScore = Math.min(Math.max(cosine, minimumSemanticScore), 1);
        }
      }
      const score = lexicalScore + semanticScore;
      if (score > 0)
        results.push({
          source,
          text,
          matches,
          lexicalScore,
          semanticScore,
          score,
        });
    }
  } catch {
    return { status: "embedding-failed" };
  }
  return { status: "ok", results: results.sort(compareRankedPassages) };
}
