import { Buffer } from "node:buffer";
import { expect, it } from "vitest";
import { encodeEquityCsv } from "./csv-output.ts";

it("labels CSV separately and quotes headers, delimiters, quotes and multiline text", () => {
  const result = encodeEquityCsv(
    ["Fixture, label", "Exact amount", "Notes"],
    [
      [
        'Fictional "Example"',
        "9007199254740993.0000000001",
        "Line one\r\nLine two",
      ],
      ["", "0001.00", "café"],
    ],
  );
  if (!result.ok) throw new Error(result.message);
  expect(result.value).toMatchObject({
    name: "equity.csv",
    mediaType: "text/csv; charset=utf-8",
  });
  expect(Buffer.from(result.value.bytes).toString("utf8")).toBe(
    '"Fixture, label","Exact amount","Notes"\r\n' +
      '"Fictional ""Example""","9007199254740993.0000000001","Line one\r\nLine two"\r\n' +
      '"","0001.00","café"\r\n',
  );
});

it.each([
  "=1+1",
  "+1.2300",
  "-1.00",
  "@SUM(1)",
  "  =1",
  "\u00a0+1",
  "\u200b-1",
  "\ufeff＠SUM(1)",
  "＝1",
  "＋1",
  "－1",
  "\u007f=1",
  "\u0001+1",
  "\tFixture",
  " \rFixture",
  "\nFixture",
  "\u0085Fixture",
])("protects formula or control-prefixed cells and headers", (value) => {
  const result = encodeEquityCsv([value], [[value]]);
  if (!result.ok) throw new Error(result.message);
  expect(Buffer.from(result.value.bytes).toString()).toBe(
    `"'${value}"\r\n"'${value}"\r\n`,
  );
});

it("keeps an apparent delimiter and formula inside the same escaped cell", () => {
  const result = encodeEquityCsv(["Notes"], [['Fixture";=1+1,=2+2']]);
  if (!result.ok) throw new Error(result.message);
  expect(Buffer.from(result.value.bytes).toString()).toBe(
    '"Notes"\r\n"Fixture"";=1+1,=2+2"\r\n',
  );
});

it("rejects ragged, nontext and unsafe cells without returning partial output", () => {
  for (const rows of [
    [["short"]],
    [["fixture", 1 as unknown as string]],
    [["fixture", "\0"]],
  ]) {
    expect(encodeEquityCsv(["One", "Two"], rows)).toEqual({
      ok: false,
      code: "unsafe_input",
      message: "Equity CSV requires a rectangular table of text cells.",
    });
  }
  expect(encodeEquityCsv(["Notes"], [["a".repeat(16_385)]])).toMatchObject({
    ok: false,
    code: "input_limit",
  });
});
