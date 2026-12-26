// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { pdfProcessingLimits } from "./limits.ts";
import {
  createBlankSealReservation,
  PDF_SEAL_TOKEN_LENGTH,
} from "./seal-reservation.ts";
import { PdfValueReader } from "./values.ts";

const encode = (input: string) => new TextEncoder().encode(input);

function parse(input: string) {
  const bytes = encode(input);
  return new PdfValueReader(bytes).read(0, bytes.length);
}

describe("bounded PDF values", () => {
  it("keeps byte spans for nested values and escaped dictionary keys", () => {
    const input = "  << /A#42 [/Page << /Empty null >>] /ab false >>\nendobj";
    const reader = new PdfValueReader(encode(input));
    const value = reader.read(0, input.length);
    expect(value).toMatchObject({
      kind: "dictionary",
      start: 2,
      end: input.indexOf("\n"),
    });
    if (value.kind !== "dictionary") {
      throw new Error("Expected a synthetic dictionary.");
    }
    expect(value.entries.get("AB")).toEqual({
      key: { kind: "name", name: "AB", start: 5, end: 10 },
      value: {
        kind: "array",
        start: 11,
        end: 36,
        items: [
          { kind: "name", name: "Page", start: 12, end: 17 },
          {
            kind: "dictionary",
            start: 18,
            end: 35,
            entries: new Map([
              [
                "Empty",
                {
                  key: { kind: "name", name: "Empty", start: 21, end: 27 },
                  value: { kind: "null", start: 28, end: 32 },
                },
              ],
            ]),
          },
        ],
      },
    });
    expect(value.entries.get("ab")?.value).toMatchObject({
      kind: "boolean",
      value: false,
    });
    expect(reader.skipSeparators(value.end, input.length)).toBe(value.end + 1);
  });

  it("distinguishes references, integers and reals in arrays", () => {
    expect(parse("[1 2%ref\r\nR 003 +4 -7 .5 6. -0.0]")).toEqual({
      kind: "array",
      start: 0,
      end: 33,
      items: [
        {
          kind: "reference",
          objectNumber: 1,
          generation: 2,
          start: 1,
          end: 11,
        },
        { kind: "integer", value: 3, start: 12, end: 15 },
        { kind: "integer", value: 4, start: 16, end: 18 },
        { kind: "integer", value: -7, start: 19, end: 21 },
        { kind: "real", value: 0.5, start: 22, end: 24 },
        { kind: "real", value: 6, start: 25, end: 27 },
        { kind: "real", value: -0, start: 28, end: 32 },
      ],
    });
    expect(parse("[1 2 3]")).toMatchObject({
      items: [{ value: 1 }, { value: 2 }, { value: 3 }],
    });
    expect(parse("9007199254740991 65535 R")).toMatchObject({
      kind: "reference",
      objectNumber: Number.MAX_SAFE_INTEGER,
      generation: 65_535,
    });
  });

  it("preserves raw strings and skips PDF separators", () => {
    const literal =
      "(nested (child) \\( \\) \\\\ \\053 \\n % < > \\\r\ncontinued)";
    const prefix = "\0\t\n\f\r % comment\n";
    const input = prefix + literal + "<a\nB C >%end";
    const reader = new PdfValueReader(encode(input));
    const first = reader.read(0, input.length);
    expect(first).toEqual({
      kind: "literal_string",
      start: prefix.length,
      end: prefix.length + literal.length,
    });
    expect(reader.copyBytes(first.start, first.end)).toEqual(encode(literal));
    const second = reader.read(first.end, input.length);
    expect(second).toEqual({
      kind: "hex_string",
      start: first.end,
      end: input.indexOf("%end"),
    });
    expect(reader.skipSeparators(second.end, input.length)).toBe(input.length);
    expect(parse("/X#23A#2f#FF")).toMatchObject({ name: "X#A/ÿ" });
    expect(parse("<< /__proto__ true >>")).toMatchObject({
      entries: new Map([
        [
          "__proto__",
          {
            key: { kind: "name", name: "__proto__", start: 3, end: 13 },
            value: { kind: "boolean", value: true, start: 14, end: 18 },
          },
        ],
      ]),
    });
  });

  it("reads the full T19 token and the writer's ByteRange array", () => {
    const before = encode("<<\n/ByteRange [ 0 41 65579 4 ]\n/Contents ");
    const token = createBlankSealReservation();
    const after = encode("\n>>\n");
    const bytes = new Uint8Array(before.length + token.length + after.length);
    bytes.set(before);
    bytes.set(token, before.length);
    bytes.set(after, before.length + token.length);
    const reader = new PdfValueReader(bytes);
    const value = reader.read(0, bytes.length);
    if (value.kind !== "dictionary") {
      throw new Error("Expected a synthetic signature dictionary.");
    }

    expect(value.entries.get("ByteRange")?.value).toMatchObject({
      kind: "array",
      items: [
        { kind: "integer", value: 0 },
        { kind: "integer", value: before.length },
        { kind: "integer", value: before.length + token.length },
        { kind: "integer", value: after.length },
      ],
    });
    expect(value.entries.get("Contents")?.value).toEqual({
      kind: "hex_string",
      start: before.length,
      end: before.length + PDF_SEAL_TOKEN_LENGTH,
    });
    const original = reader.copyBytes(
      before.length,
      before.length + token.length,
    );
    expect(original).toEqual(token);
    expect(value.end).toBe(bytes.length - 1);
  });

  it.each([
    "<< /A true /A null >>",
    "<< /Name true /N#61me false >>",
    "<< /#2f true /#2F false >>",
    "<< true 1 >>",
    "<< /A >>",
    "<< /A 1 >",
    "[1",
    "[1+2]",
    "[{}]",
    "/",
    "/a#0x",
    "/a#2",
    "/a#00",
    "/a{b",
    "/é",
    "12x",
    "1e2",
    ".",
    "trueish",
    "null\x0b",
    "\u00a0true",
    "9007199254740992",
    "[1 9007199254740992 R]",
    "[1 65536 R]",
    "[0 0 R]",
    "[01 0 R]",
    "[+1 0 R]",
    "[1 00 R]",
    "[1 +0 R]",
    "[1 -1 R]",
    "[1.0 0 R]",
    "[1 0 Rx]",
    "(unterminated",
    "(invalid\\q)",
    "(dangling\\",
    "<AB",
    "<A%comment\nB>",
    "<Q>",
    "xref",
  ])("rejects malformed or unsupported input %s", (input) => {
    expect(() => parse(input)).toThrow("invalid_pdf_value");
  });

  it("ends the dictionary before a separate stream marker", () => {
    const input = "<<>>stream";
    const reader = new PdfValueReader(encode(input));
    expect(reader.read(0, input.length).end).toBe(4);
    expect(() => reader.read(4, input.length)).toThrow("invalid_pdf_value");
  });

  it("snapshots the exact view and respects both bounds", () => {
    const source = encode("prefix [1 0 R] suffix");
    const view = source.subarray(7, 14);
    const reader = new PdfValueReader(view);
    source.fill(0);
    expect(reader.copyBytes(0, 7)).toEqual(encode("[1 0 R]"));
    reader.copyBytes(0, 7).fill(0);
    expect(reader.read(1, 6)).toMatchObject({
      kind: "reference",
      start: 1,
      end: 6,
    });
    expect(() => reader.read(0, 6)).toThrow("invalid_pdf_value");
    expect(() => reader.read(0, 8)).toThrow("invalid_pdf_value");
    expect(() => reader.read(-1, 5)).toThrow("invalid_pdf_value");
    expect(() => reader.read(1.5, 5)).toThrow("invalid_pdf_value");
    expect(() => reader.read(5, 1)).toThrow("invalid_pdf_value");
  });

  it("rejects views that cannot supply a stable bounded snapshot", () => {
    const detached = encode("1");
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    for (const bytes of [
      null,
      new DataView(new ArrayBuffer(1)),
      new Uint8Array(new SharedArrayBuffer(1)),
      new Uint8Array(pdfProcessingLimits.standardBytesPerArtifact + 1),
      detached,
    ]) {
      expect(() => new PdfValueReader(bytes)).toThrow("invalid_pdf_value");
    }
  });

  it("enforces individual token, nesting and container count limits", () => {
    expect(parse("[".repeat(32) + "]".repeat(32)).kind).toBe("array");
    expect(parse("[" + "/a".repeat(4096) + "]").kind).toBe("array");
    const entries = Array.from(
      { length: 4097 },
      (_, index) => "/K" + index + " 1",
    );
    for (const input of [
      "[".repeat(33) + "]".repeat(33),
      "(".repeat(33) + ")".repeat(33),
      "[" + "/a".repeat(4097) + "]",
      "<<" + entries.join("\n") + ">>",
      "/" + "x".repeat(1025),
      "0".repeat(65),
      "<" + "0".repeat(PDF_SEAL_TOKEN_LENGTH - 1) + ">",
      "(" + "x".repeat(PDF_SEAL_TOKEN_LENGTH - 1) + ")",
    ]) {
      expect(() => parse(input)).toThrow("pdf_value_limit");
    }
  });

  it("charges repeated lookahead to the same work budget", () => {
    const input = "1 % " + "x".repeat(100) + "\n 2";
    const reader = new PdfValueReader(encode(input));
    expect(reader.read(0, input.length)).toEqual({
      kind: "integer",
      value: 1,
      start: 0,
      end: 1,
    });
    expect(() => {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        reader.read(0, input.length);
      }
    }).toThrow("pdf_value_limit");
  });

  it("limits cumulative values across disjoint ranges", () => {
    const bytes = encode("/a".repeat(100_001));
    const reader = new PdfValueReader(bytes);
    for (let offset = 0; offset < 200_000; offset += 2) {
      reader.read(offset, offset + 2);
    }
    expect(() => reader.read(200_000, bytes.length)).toThrow("pdf_value_limit");
  });
});
