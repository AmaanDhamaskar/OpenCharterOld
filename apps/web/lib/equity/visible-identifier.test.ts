import { expect, it } from "vitest";
import { visibleIdentifier } from "./visible-identifier";

it("keeps ordinary identifiers readable", () => {
  expect(visibleIdentifier("fictional-Stock_012.3")).toBe(
    "fictional-Stock_012.3",
  );
});

it("keeps whitespace, literal escapes and Unicode spellings distinct", () => {
  const cases = [
    ["tx a", String.raw`tx\u0020a`],
    ["tx  a", String.raw`tx\u0020\u0020a`],
    ["tx\na", String.raw`tx\u000aa`],
    ["tx\ta", String.raw`tx\u0009a`],
    ["tx\u007fa", String.raw`tx\u007fa`],
    ["tx\\u0020a", String.raw`tx\\u0020a`],
    ["tx\u00a0a", String.raw`tx\u00a0a`],
    ["tx\u0430", String.raw`tx\u0430`],
    ["tx\u202ea", String.raw`tx\u202ea`],
    ["tx\u200ba", String.raw`tx\u200ba`],
    ["tx\u00e9", String.raw`tx\u00e9`],
    ["txe\u0301", String.raw`txe\u0301`],
    ["tx\u{1f680}", String.raw`tx\ud83d\ude80`],
  ] as const;
  for (const [id, expected] of cases)
    expect(visibleIdentifier(id)).toBe(expected);
});
