// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import { rankingWords } from "./ranking-input.ts";

export type RankingEmbeddingAdapter = Readonly<{
  dimensions: number;
  embed(text: string): readonly number[] | Promise<readonly number[]>;
}>;

const concepts = [
  [
    "board approval",
    "director written consent",
    "directors endorsed",
    "approved by the board",
  ],
  ["quorum", "minimum attendance", "enough directors present"],
  [
    "valuation cap",
    "conversion price ceiling",
    "maximum company value",
    "capped conversion price",
  ],
  ["conversion discount", "discounted conversion", "reduced share price"],
];

export const offlineRankingEmbedding: RankingEmbeddingAdapter = Object.freeze({
  dimensions: concepts.length,
  embed(text: string) {
    const words = Array.from(rankingWords(text), (word) => word.key);
    const phrase = ` ${words.join(" ")} `;
    return concepts.map((aliases) =>
      Number(aliases.some((alias) => phrase.includes(` ${alias} `))),
    );
  },
});

export function unitVector(
  raw: unknown,
  dimensions: number,
): number[] | undefined {
  if (types.isProxy(raw) || !Array.isArray(raw) || raw.length !== dimensions)
    return undefined;
  const values: number[] = [];
  for (let i = 0; i < dimensions; i++) {
    const value: unknown = Object.getOwnPropertyDescriptor(raw, i)?.value;
    if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
    values.push(value);
  }

  // Scaling first avoids overflow and underflow when normalizing finite values.
  const scale = Math.max(...values.map(Math.abs));
  if (scale === 0) return values;
  const scaled = values.map((value) => value / scale);
  const magnitude = Math.hypot(...scaled);
  return scaled.map((value) => value / magnitude);
}
