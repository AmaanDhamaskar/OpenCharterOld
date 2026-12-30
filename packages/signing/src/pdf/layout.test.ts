// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { readPdfLayout } from "./layout.ts";
import { PdfValueReader } from "./values.ts";

const binary =
  "\x00\x89\xff\nendstream\nendobj\n9 0 obj\nxref\ntrailer\nstartxref\n0\n%%EOF";
const bytes = (text: string) =>
  Uint8Array.from(text, (char) => char.charCodeAt(0));

function stream(payload: string, eol = "\n", entries = ""): string {
  return (
    "<< /Length " +
    payload.length +
    entries +
    " >>" +
    eol +
    "stream" +
    eol +
    payload +
    eol +
    "endstream"
  );
}

function controlObjects(eol = "\n"): Record<number, string> {
  return {
    1: "<< /Type /Catalog /Pages 2 0 R /Probe 5 0 R >>",
    2: "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1 1] /Contents 4 0 R >>",
    4: stream("q Q", eol),
    5: stream(binary, eol),
  };
}

type FixtureOptions = {
  eol?: "\n" | "\r\n";
  objects?: Record<number, string>;
  order?: number[];
  gap?: string;
  trailerEntries?: string;
};

function fixture(options: FixtureOptions = {}) {
  const eol = options.eol ?? "\n";
  const objects = options.objects ?? controlObjects(eol);
  const order = options.order ?? Object.keys(objects).map(Number);
  const offsets: number[] = [0];
  let text = ["%PDF-1.7", "%\x81\x81\x81\x81", "", ""].join(eol);
  for (const number of order) {
    offsets[number] = text.length;
    text += [number + " 0 obj", objects[number], "endobj", "", ""].join(eol);
    if (number === 1) {
      text += options.gap ?? "";
    }
  }
  const xrefStart = text.length;
  const padding = eol === "\n" ? " " : "";
  const rows = offsets.map((offset, number) =>
    number === 0
      ? "0000000000 65535 f" + padding
      : String(offset).padStart(10, "0") + " 00000 n" + padding,
  );
  const trailer =
    "<< /Size " +
    offsets.length +
    " /Root 1 0 R" +
    (options.trailerEntries ?? "") +
    " >>";
  text += [
    "xref",
    "0 " + offsets.length,
    ...rows,
    "",
    "trailer",
    trailer,
    "",
    "startxref",
    String(xrefStart),
    "%%EOF",
  ].join(eol);
  return { text, offsets, rows, xrefStart };
}

function parse(text: string, maxXrefEntries?: number) {
  return readPdfLayout(new PdfValueReader(bytes(text)), maxXrefEntries);
}

describe("single classic PDF revision", () => {
  it("skips binary payloads using a stable view", () => {
    const { text, offsets, xrefStart } = fixture();
    const backing = bytes("junk" + text + "junk");
    const view = backing.subarray(4, backing.length - 4);
    const reader = new PdfValueReader(view);
    view.fill(0);
    const layout = readPdfLayout(reader);

    expect(layout).toMatchObject({
      byteLength: text.length,
      version: "1.7",
      xrefStart,
      startXrefStart: text.lastIndexOf("startxref"),
      eofStart: text.length - 5,
      root: { kind: "reference", objectNumber: 1, generation: 0 },
    });
    expect([...layout.objects.keys()]).toEqual([1, 2, 3, 4, 5]);
    const object = layout.objects.get(5);
    const payloadStart = text.indexOf(binary);
    expect(object).toMatchObject({
      start: offsets[5],
      end: xrefStart - 2,
      stream: { start: payloadStart, end: payloadStart + binary.length },
    });
    const payload = reader.copyBytes(
      payloadStart,
      payloadStart + binary.length,
    );
    expect(payload).toEqual(bytes(binary));
    expect(reader.copyBytes(layout.root.start, layout.root.end)).toEqual(
      bytes("1 0 R"),
    );
  });

  it("accepts CRLF rows, reordered objects and a closing newline", () => {
    const { text, offsets } = fixture({
      eol: "\r\n",
      order: [5, 1, 3, 4, 2],
    });
    const layout = parse(text + "\r\n");
    expect([...layout.objects.keys()]).toEqual([5, 1, 3, 4, 2]);
    expect(layout.objects.get(3)?.start).toBe(offsets[3]);
  });

  it("accepts adjacent subsections, metadata and an empty stream", () => {
    const objects = {
      ...controlObjects(),
      4: stream(""),
      6: "<< /Title (Synthetic) >>",
    };
    const { text, rows } = fixture({
      objects,
      trailerEntries: " /Info 6 0 R /ID [<0011> (id)]",
    });
    const between = rows[2] + "\n" + rows[3];
    const split = text
      .replace(between, rows[2] + "\n3 4\n" + rows[3])
      .replace("xref\n0 7\n", "xref\n0 3\n");
    const layout = parse(split, rows.length);
    expect(() => parse(split, rows.length - 1)).toThrow("pdf_layout_limit");
    const start = text.indexOf("\nstream\n\nendstream") + "\nstream\n".length;
    expect(layout.objects.get(4)?.stream).toEqual({ start, end: start });
    expect(layout.trailer.entries.has("Info")).toBe(true);
  });

  it.each([
    [
      "wrong entry count",
      (pdf: string) => pdf.replace("xref\n0 6", "xref\n0 7"),
    ],
    [
      "missing entry",
      (pdf: string) => pdf.replace(/^[0-9]{10} 00000 n \n/m, ""),
    ],
    [
      "unexpected free entry",
      (pdf: string) => pdf.replace("00000 n", "00000 f"),
    ],
    [
      "unsupported generation",
      (pdf: string) => pdf.replace("00000 n", "00001 n"),
    ],
    ["bad sentinel", (pdf: string) => pdf.replace("65535 f", "65534 f")],
    ["mis-sized row", (pdf: string) => pdf.replace("65535 f ", "65535 f")],
    [
      "inexact xref word",
      (pdf: string) => pdf.replace("\nxref\n0 6", "\nxref \n0 6"),
    ],
    [
      "missing subsection count",
      (pdf: string) => pdf.replace("xref\n0 6", "xref\n0"),
    ],
    [
      "numeric overflow",
      (pdf: string) => pdf.replace("xref\n0 6", "xref\n0 9007199254740992"),
    ],
    ["wrong size", (pdf: string) => pdf.replace("/Size 6", "/Size 5")],
    ["short size token", (pdf: string) => pdf.replace("/Size 6", "/Size")],
    [
      "wrong startxref offset",
      (pdf: string) =>
        pdf.replace(/startxref\n[0-9]+\n%%EOF$/, "startxref\n1\n%%EOF"),
    ],
    ["padded end marker", (pdf: string) => pdf + " "],
    ["extra final blank line", (pdf: string) => pdf + "\n\n"],
    ["appended bytes", (pdf: string) => pdf + "\nsynthetic"],
    [
      "missing footer line break",
      (pdf: string) => pdf.replace(/\n%%EOF$/, "%%EOF"),
    ],
    [
      "unsupported header",
      (pdf: string) => pdf.replace("%PDF-1.7", "%PDF-2.0"),
    ],
    ["leading bytes", (pdf: string) => " " + pdf],
  ] as const)("rejects %s", (_name, change) => {
    expect(() => parse(change(fixture().text))).toThrow("invalid_pdf_layout");
  });

  it("rejects duplicate and skipped subsection identities", () => {
    const { text, rows } = fixture();
    const first = text.replace("xref\n0 6\n", "xref\n0 3\n");
    const between = rows[2] + "\n" + rows[3];
    for (const number of [2, 4]) {
      const split = rows[2] + "\n" + number + " 3\n" + rows[3];
      expect(() => parse(first.replace(between, split))).toThrow(
        "invalid_pdf_layout",
      );
    }
  });

  it("rejects invalid offsets and comments across object spans", () => {
    const { text, offsets, rows } = fixture();
    for (const offset of [offsets[1], offsets[2] + 1, text.indexOf(binary)]) {
      const row = String(offset).padStart(10, "0") + " 00000 n ";
      expect(() => parse(text.replace(rows[2], row))).toThrow(
        "invalid_pdf_layout",
      );
    }
    for (const gap of ["% hidden\n", "% continuation "]) {
      expect(() => parse(fixture({ gap }).text)).toThrow("invalid_pdf_layout");
    }
  });

  it("rejects unindexed objects and trailing revisions", () => {
    const gap = "9 0 obj\n(null)\nendobj\n";
    expect(() => parse(fixture({ gap }).text)).toThrow("invalid_pdf_layout");

    const { text, xrefStart } = fixture();
    const nextTable = text.length + 1;
    const oldFooter = "\nstartxref\n" + xrefStart + "\n";
    const newFooter = "\nstartxref\n" + nextTable + "\n";
    const appended = text.slice(xrefStart).replace(oldFooter, newFooter);
    expect(() => parse(text + "\n" + appended)).toThrow("invalid_pdf_layout");
  });

  it.each([
    " /Prev 0",
    " /XRefStm 0",
    " /Encr#79pt null",
    " /#52oot 1 0 R",
    " /Info []",
    " /ID [(one)]",
  ])("rejects unsupported or ambiguous trailer structure %#", (extra) => {
    expect(() => parse(fixture({ trailerEntries: extra }).text)).toThrow(
      "invalid_pdf_layout",
    );
  });

  it.each(["", " /Root null", " /Root 1 1 R", " /Root 6 0 R", " /Root 2 0 R"])(
    "requires one exact generation-zero catalog reference %#",
    (replacement) => {
      const { text } = fixture();
      expect(() => parse(text.replace(" /Root 1 0 R", replacement))).toThrow(
        "invalid_pdf_layout",
      );
    },
  );

  it.each([
    "<< /Type /#58Ref >>",
    stream("data", "\n", " /Type /ObjStm"),
    stream("data", "\n", " /Type 6 0 R"),
    stream("data", "\n", " /Filter [/#43rypt]"),
    stream("data", "\n", " /F (file.pdf)"),
    "<< /Linearized 1 >>",
    "<< /Unused [<< /Ref 9 0 R >>] >>",
    "<< /Unused [<< /Ref 1 1 R >>] >>",
    "<< /Key 1 /#4Bey 2 >>",
  ])("checks object types and all references %#", (value) => {
    const objects = { ...controlObjects(), 6: value };
    expect(() => parse(fixture({ objects }).text)).toThrow(
      "invalid_pdf_layout",
    );
  });

  it.each([
    ["missing length", "<< >>\nstream\nabc\nendstream"],
    ["unsafe length", "<< /Length 9007199254740992 >>\nstream\nabc\nendstream"],
    [
      "length outside span",
      "<< /Length 9007199254740991 >>\nstream\nabc\nendstream",
    ],
    ["indirect length", "<< /Length 6 0 R >>\nstream\nabc\nendstream"],
    ["duplicate length", "<< /Length 3 /L#65ngth 3 >>\nstream\nabc\nendstream"],
    ["noninteger length", "<< /Length 3.0 >>\nstream\nabc\nendstream"],
    ["noncanonical length", "<< /Length +3 >>\nstream\nabc\nendstream"],
    ["negative length", "<< /Length -1 >>\nstream\nabc\nendstream"],
    ["length before payload end", "<< /Length 2 >>\nstream\nabc\nendstream"],
    ["length after payload end", "<< /Length 4 >>\nstream\nabc\nendstream"],
    ["missing dictionary delimiter", "<< /Length 3\nstream\nabc\nendstream"],
    ["missing stream EOL", "<< /Length 3 >>\nstream abc\nendstream"],
    ["bare CR after stream", "<< /Length 3 >>\nstream\rabc\nendstream"],
    ["missing endstream EOL", "<< /Length 3 >>\nstream\nabcendstream"],
    ["joined endstream", "<< /Length 3 >>\nstream\nabc\nendstreammore"],
    ["extra value", "<< /Length 3 >>\nstream\nabc\nendstream\nnull"],
    ["missing stream dictionary", "3\nstream\nabc\nendstream"],
  ] as const)("rejects %s", (_name, value) => {
    const objects = { ...controlObjects(), 5: value, 6: "3" };
    expect(() => parse(fixture({ objects }).text)).toThrow(
      "invalid_pdf_layout",
    );
  });

  it("checks endobj token boundaries even with correct offsets", () => {
    const { text } = fixture({ gap: " \n" });
    const joined = text.replace("endobj\n\n \n", "endobjBAD\n");
    expect(() => parse(joined)).toThrow("invalid_pdf_layout");
  });

  it("returns a fixed limit failure for xref and shared value budgets", () => {
    const { text } = fixture();
    const overLimit = text.replace("xref\n0 6", "xref\n0 16385");
    expect(() => parse(overLimit)).toThrow("pdf_layout_limit");
    expect(() => parse(overLimit, 16_385)).toThrow("pdf_layout_limit");
    const nested = "[".repeat(33) + "null" + "]".repeat(33);
    const objects = { ...controlObjects(), 6: nested };
    expect(() => parse(fixture({ objects }).text)).toThrow("pdf_layout_limit");
  });
});
