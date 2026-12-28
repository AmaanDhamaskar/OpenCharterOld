import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  checkSigningGlyphTable,
  generateSigningGlyphTable,
  renderSigningGlyphTable,
} from "../../scripts/generate-signing-glyph-table.ts";
import { lookupSigningGlyph } from "./signing-glyphs.ts";

const vendor = new URL("../../third-party/spleen/", import.meta.url);
const table = new URL("./signing-glyph-table.generated.ts", import.meta.url);
const bdf = readFileSync(new URL("spleen-12x24.bdf", vendor));
const notice = readFileSync(new URL("LICENSE", vendor));
const committed = readFileSync(table, "utf8");
const source = bdf.toString("utf8");
const noticeText = notice.toString("utf8");

const recordPattern = /\nENCODING (\d+)\n.*?\nBITMAP\n(.*?)\nENDCHAR\n/gs;
const sourceRows = new Map<number, string[]>();
for (const [, codePoint, rows] of source.matchAll(recordPattern)) {
  sourceRows.set(Number(codePoint), rows.split("\n"));
}

function replaceRows(codePoint: number, rows: string[]): string {
  const recordStart = source.indexOf("\nENCODING " + codePoint + "\n");
  const bitmap = "\nBITMAP\n";
  const rowStart = source.indexOf(bitmap, recordStart) + bitmap.length;
  const rowEnd = source.indexOf("\nENDCHAR\n", rowStart);
  return source.slice(0, rowStart) + rows.join("\n") + source.slice(rowEnd);
}

describe("fixed signing glyph lookup", () => {
  test("matches the repertoire and pinned top-down rows", () => {
    const latin = Array.from({ length: 256 }, (_, i) => String.fromCharCode(i));
    const permitted = latin.filter((value) => /^[ -~¡-¬®-ÿ]$/u.test(value));
    const supported: string[] = [];
    for (let codePoint = 0; codePoint <= 0xffff; codePoint++) {
      const character = String.fromCharCode(codePoint);
      if (lookupSigningGlyph(character)) supported.push(character);
    }
    expect(permitted).toHaveLength(189);
    expect(supported).toEqual(permitted);

    const distinct = new Set<string>();
    for (const character of permitted) {
      const rows = [...(lookupSigningGlyph(character) ?? [])];
      const pinned = sourceRows.get(character.charCodeAt(0));
      const expected = pinned?.map((row) => Number("0x" + row) / 16);
      expect(rows).toHaveLength(24);
      expect(rows).toEqual(expected);
      const inkRows = rows.filter((row) => row !== 0).length;
      const minimum = /^[A-Z0-9]$/.test(character) ? 15 : 1;
      if (character === " ") {
        expect(inkRows).toBe(0);
      } else {
        expect(inkRows).toBeGreaterThanOrEqual(minimum);
      }
      distinct.add(rows.join(","));
    }
    expect(distinct.size).toBe(189);
  });

  test.each([
    [
      " ",
      "000 000 000 000 000 000 000 000 000 000 000 000 000 000 000 000 000 000 000 000 000 000 000 000",
    ],
    [
      "!",
      "000 000 000 000 060 060 060 060 060 060 060 060 060 060 060 000 000 060 060 000 000 000 000 000",
    ],
    [
      "0",
      "000 000 000 000 1F8 30C 606 606 60E 61E 636 666 6C6 786 706 606 606 30C 1F8 000 000 000 000 000",
    ],
    [
      "A",
      "000 000 000 000 1F8 30C 606 606 606 606 606 7FE 606 606 606 606 606 606 606 000 000 000 000 000",
    ],
    [
      "g",
      "000 000 000 000 000 000 000 000 1FE 306 606 606 606 606 606 606 606 306 1FC 00C 006 006 00C 3F8",
    ],
    [
      "É",
      "018 030 060 000 1FE 300 600 600 600 600 600 7F8 600 600 600 600 600 300 1FE 000 000 000 000 000",
    ],
  ])("returns literal bitmap rows for %j", (character, rows) => {
    expect(lookupSigningGlyph(character)).toEqual(
      Uint16Array.from(rows.split(" "), (word) => Number.parseInt(word, 16)),
    );
  });

  const unsupported = [
    "",
    "AA",
    "\u00a0",
    "\u00ad",
    "E\u0301",
    "\u0301",
    "“",
    "—",
    "😀",
    "\ud800",
    "\udfff",
  ];
  test.each(unsupported)("rejects input %j", (character) => {
    expect(lookupSigningGlyph(character)).toBeUndefined();
  });

  test("returns independent buffers on repeated lookups", () => {
    const first = lookupSigningGlyph("É")!;
    const second = lookupSigningGlyph("É")!;
    const expected = second.slice();
    new Uint16Array(first.buffer).fill(0xffff);
    expect(second).toEqual(expected);
    expect(lookupSigningGlyph("É")).toEqual(expected);
  });
});

describe("offline signing glyph derivation", () => {
  test("checks and regenerates a stale table through the CLI", () => {
    const directory = mkdtempSync(join(tmpdir(), "signing-glyphs-"));
    try {
      const script = join("scripts", "generate-signing-glyph-table.ts");
      const vendorDirectory = join(directory, "third-party", "spleen");
      const pdf = join(directory, "src", "pdf");
      const fixtureTable = join(pdf, "signing-glyph-table.generated.ts");
      mkdirSync(join(directory, "scripts"));
      mkdirSync(vendorDirectory, { recursive: true });
      mkdirSync(pdf, { recursive: true });
      copyFileSync(
        new URL(
          "../../scripts/generate-signing-glyph-table.ts",
          import.meta.url,
        ),
        join(directory, script),
      );
      writeFileSync(join(directory, "package.json"), '{"type":"module"}\n');
      writeFileSync(join(vendorDirectory, "spleen-12x24.bdf"), bdf);
      writeFileSync(join(vendorDirectory, "LICENSE"), notice);

      const stale = committed.replace("  32:", "  31:");
      writeFileSync(fixtureTable, stale);
      const run = (...args: string[]) =>
        spawnSync(process.execPath, [script, ...args], {
          cwd: directory,
          encoding: "utf8",
          timeout: 5_000,
        });

      const rejected = run("--check");
      expect(rejected.status).toBe(1);
      expect(rejected.stderr).toContain(
        "Generated signing glyph table is out of date.",
      );
      expect(readFileSync(fixtureTable, "utf8")).toBe(stale);

      expect(run().status).toBe(0);
      expect(readFileSync(fixtureTable, "utf8")).toBe(committed);
      expect(run("--check").status).toBe(0);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("reproduces the table and includes the upstream notice", () => {
    checkSigningGlyphTable(committed, generateSigningGlyphTable(bdf, notice));
    expect(committed).toContain(noticeText);
    const stale = committed.replace("  32:", "  31:");
    const compare = () => checkSigningGlyphTable(stale, committed);
    expect(compare).toThrow("out of date");
  });

  test.each([
    ["STARTFONT 2.1", "STARTFONT 2.2", "STARTFONT"],
    ["FONTBOUNDINGBOX 12 24 0 -5", "FONTBOUNDINGBOX 12 24 0 -4", "BOUNDINGBOX"],
    ['CHARSET_REGISTRY "ISO10646"', 'CHARSET_REGISTRY "ISO8859"', "REGISTRY"],
    ["FONT_ASCENT 19", "FONT_ASCENT 18", "FONT_ASCENT"],
    ["FONT_DESCENT 5", "FONT_DESCENT 6", "FONT_DESCENT"],
    ["DWIDTH 12 0", "DWIDTH 11 0", "DWIDTH"],
    ["BBX 12 24 0 -5", "BBX 12 24 1 -5", "BBX"],
    ["ENCODING 33\n", "ENCODING 32\n", "Duplicate BDF ENCODING"],
    ["ENCODING 33\n", "ENCODING 128\n", "Missing signing glyphs"],
    ["ENCODING 33\n", "ENCODING 55296\n", "Invalid BDF ENCODING"],
    ["CHARS 1018", "CHARS 1017", "ENDFONT"],
    ["ENDFONT\n", "ENDFONT\nextra\n", "Unexpected data after BDF ENDFONT"],
  ])("rejects malformed BDF %s", (original, altered, message) => {
    const input = source.replace(original, altered);
    expect(input).not.toBe(source);
    expect(() => renderSigningGlyphTable(input, noticeText)).toThrow(message);
  });

  const blank = Array<string>(23).fill("0000");
  test.each([
    ["invalid hex", ["GGGG", ...blank], "Invalid BDF bitmap row"],
    ["short row", ["000", ...blank], "Invalid BDF bitmap row"],
    ["missing row", blank, "Invalid BDF bitmap row"],
    ["extra row", ["0000", "0000", ...blank], "ENDCHAR"],
    ["pad bits", ["0001", ...blank], "Nonzero BDF bitmap padding"],
    ["space with ink", ["0100", ...blank], "Invalid signing glyph ink"],
  ])("rejects bitmap %s", (_, rows, message) => {
    const input = replaceRows(32, rows);
    expect(() => renderSigningGlyphTable(input, noticeText)).toThrow(message);
  });

  test.each([
    [33, Array<string>(24).fill("0000"), "Invalid signing glyph ink"],
    [33, sourceRows.get(34)!, "Duplicate signing glyph bitmap"],
    [48, ["0100", ...Array<string>(23).fill("0000")], "fewer than 15 ink rows"],
    [65, ["0100", ...Array<string>(23).fill("0000")], "fewer than 15 ink rows"],
  ])("rejects invalid ink for encoding %i", (codePoint, rows, message) => {
    expect(() =>
      renderSigningGlyphTable(replaceRows(codePoint, rows), noticeText),
    ).toThrow(message);
  });

  test("rejects altered input bytes even with a valid bitmap", () => {
    const changed = replaceRows(33, ["0010", ...sourceRows.get(33)!.slice(1)]);
    const derived = renderSigningGlyphTable(changed, noticeText);
    expect(() => checkSigningGlyphTable(committed, derived)).toThrow();
    const changedBdf = Buffer.from(changed);
    const changedNotice = Buffer.from("Changed notice\n");
    expect(() => generateSigningGlyphTable(changedBdf, notice)).toThrow(
      "Unexpected SHA-256 for Spleen spleen-12x24.bdf",
    );
    expect(() => generateSigningGlyphTable(bdf, changedNotice)).toThrow(
      "Unexpected SHA-256 for Spleen LICENSE",
    );
  });
});
