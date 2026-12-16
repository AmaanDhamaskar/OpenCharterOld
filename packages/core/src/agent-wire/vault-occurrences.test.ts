import { describe, expect, it } from "vitest";
import { countQuoteOccurrences } from "./vault-occurrences.ts";

function words(length: number, alphabet: readonly string[]): string[] {
  if (length === 0) return [""];
  return words(length - 1, alphabet).flatMap((prefix) =>
    alphabet.map((letter) => prefix + letter),
  );
}

function completions(template: string): string[] {
  const gap = template.indexOf("?");
  if (gap === -1) return [template];
  return ["a", "b", "_"].flatMap((letter) =>
    completions(template.slice(0, gap) + letter + template.slice(gap + 1)),
  );
}

describe("vault occurrence bounds", () => {
  it.each([1, 2, 3, 4, 5, 6])(
    "matches exhaustive completions for %i-unit quotes",
    (length) => {
      const templates = words(4, ["a", "b", "?"]);
      for (const quote of words(length, ["a", "b"])) {
        for (const prefix of templates) {
          const template = prefix + quote;
          const ranges = Array.from(template.matchAll(/[^?]+/gu), (match) => ({
            start: match.index,
            text: match[0],
          }));
          const actual = countQuoteOccurrences(quote, prefix.length, ranges);
          const minimum = Array<number>(prefix.length + 1).fill(Infinity);
          const maximum = Array<number>(prefix.length + 1).fill(0);
          // Each unknown can match a quote letter or a unit absent from the
          // quote. Count real matches directly as each completed page is read.
          for (const page of completions(template)) {
            let count = 0;
            for (let start = 0; start <= prefix.length; start++) {
              if (page.startsWith(quote, start)) {
                count++;
                maximum[start] = Math.max(maximum[start], count);
              }
              minimum[start] = Math.min(minimum[start], count);
            }
          }
          expect([...actual.minimum], template).toEqual(minimum);
          expect([...actual.maximum], template).toEqual(maximum);
        }
      }
    },
  );

  it("counts UTF-16 overlaps across a page-sized gap", () => {
    const quote = "🦉".repeat(1024);
    const end = 65536 - quote.length;
    const { minimum, maximum } = countQuoteOccurrences(quote, end, [
      { start: 0, text: quote },
      { start: end, text: quote },
    ]);
    expect(minimum[end]).toBe(2);
    expect(maximum[end]).toBe(end / 2 + 1);
  });
});
