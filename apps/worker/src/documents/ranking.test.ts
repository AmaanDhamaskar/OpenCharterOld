// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it, vi } from "vitest";
import { rankingLimits } from "./ranking-input.ts";
import type { RankingPassage } from "./ranking-input.ts";
import { compareRankedPassages, rankPassages } from "./ranking.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const versionId = id(1000);
const passage = (
  n: number,
  text: string,
  overrides: Partial<RankingPassage> = {},
) =>
  Object.freeze({
    documentId: id(n),
    versionId,
    privileged: false,
    page: 1,
    start: 0,
    text,
    ...overrides,
  });
const lexicalOnly = { dimensions: 1, embed: () => [0] };

async function results(...args: Parameters<typeof rankPassages>) {
  const outcome = await rankPassages(...args);
  if (outcome.status !== "ok") throw new Error(outcome.status);
  return outcome.results;
}

it("returns each Unicode match and preserves original page coordinates and plain source text", async () => {
  const prefix = "Intro 🚀\n";
  const text = "<b>🚀 Cafe\u0301 CAFÉ 東京</b>";
  const pageText = prefix + text;
  const batch = Object.freeze([
    passage(1, text, { page: 3, start: prefix.length }),
  ]);
  const [hit] = await results("café 東京", batch);
  expect(hit.source).toEqual({
    documentId: id(1),
    versionId,
    page: 3,
    start: 9,
    end: pageText.length,
  });
  expect(
    hit.matches.map(({ start, end }) => pageText.slice(start, end)),
  ).toEqual(["Cafe\u0301", "CAFÉ", "東京"]);
  expect(hit.text).toBe(text);
  expect(hit.lexicalScore).toBe(1);
});

it("orders by score and source independently of input order and partitioning", async () => {
  const best = passage(1, "meeting minutes; board approval");
  const semantic = passage(4, "directors endorsed the bylaw");
  const last = passage(3, "minutes");
  const bySource = [
    passage(2, "meeting minutes A"),
    passage(2, "meeting minutes BC"),
    passage(2, "meeting minutes D", { start: 100 }),
    passage(2, "meeting minutes E", { page: 2 }),
    passage(2, "meeting minutes F", { versionId: id(1001) }),
    passage(3, "meeting minutes G"),
  ];
  const ordered = [best, semantic, ...bySource, last];
  const batch = [...ordered].reverse();
  const query = "board approval meeting minutes";
  const ranked = await results(query, batch);
  expect(ranked.map(({ text }) => text)).toEqual(
    ordered.map(({ text }) => text),
  );
  expect(ranked.map(({ score }) => score)).toEqual([
    2, 1, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.25,
  ]);
  const first = await results(query, batch.slice(0, 4));
  const rest = await results(query, batch.slice(4));
  expect([...first, ...rest].sort(compareRankedPassages)).toEqual(ranked);
});

it("skips privileged content and leaves the eligible batch budget intact", async () => {
  const read = vi.fn(() => {
    throw new Error("privileged property read");
  });
  const privileged = Object.defineProperties(
    { privileged: true },
    {
      text: { get: read },
      documentId: { get: read },
    },
  ) as RankingPassage;
  const candidates = Array.from(
    { length: rankingLimits.passagesPerBatch },
    (_, i) => passage(i, "minutes"),
  );
  const embed = vi.fn(async () => [1]);
  const adapter = { dimensions: 1, embed };
  expect(await results("minutes", [privileged], adapter)).toEqual([]);
  expect(embed).not.toHaveBeenCalled();
  expect(
    await results("minutes", [privileged, ...candidates], adapter),
  ).toHaveLength(candidates.length);
  expect(embed).toHaveBeenCalledTimes(candidates.length + 1);
  expect(read).not.toHaveBeenCalled();
});

it("rejects unexpected data before embedding even when it follows a valid passage", async () => {
  const embed = vi.fn(() => [1]);
  const unexpected = vi.fn(() => {
    throw new Error();
  });
  const valid = passage(1, "minutes");
  for (const invalid of [
    { ...valid, metadata: "untrusted" },
    { ...valid, page: 0 },
    { ...valid, start: Number.MAX_SAFE_INTEGER },
    { ...valid, versionId: "broken" },
    { ...valid, privileged: undefined },
    { ...valid, text: "\ud800" },
    Object.defineProperty({ ...valid }, "text", { get: unexpected }),
    new Proxy(valid, { getOwnPropertyDescriptor: unexpected }),
    valid,
  ]) {
    const batch = [valid, invalid as RankingPassage];
    expect(
      (await rankPassages("minutes", batch, { dimensions: 1, embed })).status,
    ).toBe("invalid-passage");
  }
  expect(embed).not.toHaveBeenCalled();
  expect(unexpected).not.toHaveBeenCalled();
});

it("enforces limits without clipping queries, passages or candidate lists", async () => {
  const atLimit = " ".repeat(rankingLimits.passageCodeUnits - 7) + "minutes";
  const query = " ".repeat(rankingLimits.queryCodeUnits - 7) + "minutes";
  const embed = vi.fn(() => [0]);
  const adapter = { dimensions: 1, embed };
  expect(await results(query, [passage(1, atLimit)], adapter)).toHaveLength(1);
  embed.mockClear();
  expect(
    await rankPassages(query + "x", [passage(1, atLimit)], adapter),
  ).toEqual({ status: "invalid-query" });
  expect(
    await rankPassages(query, [passage(1, atLimit + "x")], adapter),
  ).toEqual({ status: "passage-limit" });
  const tooMany = Array.from(
    { length: rankingLimits.passagesPerBatch + 1 },
    (_, i) => passage(i, "minutes"),
  );
  expect(await rankPassages(query, tooMany, adapter)).toEqual({
    status: "batch-limit",
  });
  expect(embed).not.toHaveBeenCalled();
});

it("distinguishes invalid queries and empty results", async () => {
  for (const query of ["", " \t\n", "?!", "\udc00"]) {
    expect((await rankPassages(query, [])).status).toBe("invalid-query");
  }
  expect(await results("arbitration", [])).toEqual([]);
  expect(
    await results("arbitration", [passage(1, "graphics options")]),
  ).toEqual([]);
});

it("validates adapter configuration and vectors without returning partial results", async () => {
  const batch = [passage(1, "alpha"), passage(2, "beta")];
  const embed = vi.fn(() => [1]);
  const invalidDimensions = [
    0,
    1.5,
    NaN,
    rankingLimits.embeddingDimensions + 1,
  ];
  for (const dimensions of invalidDimensions) {
    const result = await rankPassages("alpha", batch, { dimensions, embed });
    expect(result.status).toBe("invalid-adapter");
  }
  expect(embed).not.toHaveBeenCalled();
  const accessor = vi.fn(() => 1);
  const vectorWithGetter = Object.defineProperty([0], 0, { get: accessor });
  const invalidVectors = [
    [1, 2],
    [NaN],
    [Infinity],
    ["1"],
    Array(1),
    vectorWithGetter,
    null,
  ];
  for (const vector of invalidVectors) {
    const adapter = { dimensions: 1, embed: () => vector as number[] };
    expect((await rankPassages("alpha", batch, adapter)).status).toBe(
      "invalid-embedding",
    );
  }
  expect(accessor).not.toHaveBeenCalled();
  for (const malformed of [true, false]) {
    const failing = vi
      .fn()
      .mockResolvedValueOnce([1])
      .mockResolvedValueOnce([1]);
    if (malformed) failing.mockResolvedValueOnce([NaN]);
    else failing.mockRejectedValueOnce(new Error("private adapter error"));
    expect(
      await rankPassages("alpha", batch, { dimensions: 1, embed: failing }),
    ).toEqual({
      status: malformed ? "invalid-embedding" : "embedding-failed",
    });
  }
});

it("normalizes finite extreme vectors and excludes opposed similarities", async () => {
  const big = Number.MAX_VALUE;
  const small = Number.MIN_VALUE;
  const vectors: Record<string, number[]> = {
    query: [big, big],
    aligned: [small, small],
    opposed: [-big, -big],
  };
  const batch = [passage(1, "aligned"), passage(2, "opposed")];
  const [hit, ...others] = await results("query", batch, {
    dimensions: 2,
    embed: (text) => vectors[text],
  });
  expect(hit.text).toBe("aligned");
  expect(hit.semanticScore).toBeCloseTo(1);
  expect(others).toEqual([]);
});

it("includes the default adapter's exact cosine cutoff and excludes a positive similarity below it", async () => {
  const query = "board approval minimum attendance";
  // Each passage shares one concept with the query, which has two concepts.
  const atCutoff = passage(
    1,
    "Directors endorsed the conversion price ceiling.",
  );
  const belowCutoff = passage(
    2,
    "Directors endorsed a maximum company value and reduced share price.",
  );

  expect(await results(query, [belowCutoff, atCutoff])).toEqual([
    expect.objectContaining({
      text: atCutoff.text,
      matches: [],
      lexicalScore: 0,
      semanticScore: 0.5,
      score: 0.5,
    }),
  ]);
});

it("includes an exact cutoff despite rounding across many dimensions", async () => {
  const dimensions = 252;
  const queryVector = Array<number>(dimensions).fill(1);
  const passageVector = queryVector.map((_, i) => Number(i < dimensions / 4));
  const [hit] = await results("query", [passage(1, "aligned")], {
    dimensions,
    embed: (text) => (text === "query" ? queryVector : passageVector),
  });
  expect(hit?.semanticScore).toBeCloseTo(0.5, 14);
});

it("retrieves governance and financing paraphrases with no literal query words", async () => {
  const dataset = [
    ["board approval", "Directors endorsed changes.", "Board packets arrived."],
    [
      "minimum attendance",
      "Quorum was maintained.",
      "Workshop attendance is optional.",
    ],
    [
      "valuation cap",
      "Apply a conversion price ceiling.",
      "File the valuation report.",
    ],
    [
      "conversion discount",
      "Use the reduced share price.",
      "Rental discount applies.",
    ],
  ];
  const batch = dataset.flatMap(([, relevant, distractor], i) => [
    passage(i * 2, distractor),
    passage(i * 2 + 1, relevant),
  ]);
  let reciprocalRank = 0;
  for (const [query, relevant] of dataset) {
    const ranked = await results(query, batch);
    const index = ranked.findIndex((item) => item.text === relevant);
    if (index >= 0) reciprocalRank += 1 / (index + 1);
    expect(ranked[index]?.matches).toEqual([]);
    const lexical = await results(query, batch, lexicalOnly);
    expect(lexical.some((item) => item.text === relevant)).toBe(false);
  }
  expect(reciprocalRank / dataset.length).toBe(1);
});
