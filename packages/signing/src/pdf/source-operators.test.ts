// SPDX-License-Identifier: AGPL-3.0-or-later

import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readPdfLayout } from "./layout.ts";
import { readPdfSourceOperators } from "./source-operators.ts";
import { PdfValueReader } from "./values.ts";

const font = "/Subtype /Type1 /Encoding /WinAnsiEncoding /BaseFont";
const firstResources =
  "<< /Font << /F1 5 0 R >> /XObject << /Im#30 6 0 R >> >>";
const secondResources = "<< /Font << /F1 7 0 R >> /XObject << /Im0 8 0 R >> >>";
const invalid = "invalid_pdf_source_operators";
const limit = "pdf_source_operator_limit";

function stream(bytes: string, entries = "") {
  return `<< /Length ${bytes.length} ${entries} >>\nstream\n${bytes}\nendstream`;
}

function fixture(
  content: string,
  {
    tail,
    secondPage,
    compressed,
  }: { tail?: string; secondPage?: string; compressed?: boolean } = {},
) {
  const image =
    "/Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Height 1";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${secondPage ? 2 : 1} /Kids [3 0 R ${secondPage ? "4 0 R" : ""}] /MediaBox [0 0 400 300] /Resources ${firstResources} >>`,
    `<< /Type /Page /Parent 2 0 R /Contents ${tail === undefined ? "9 0 R" : "[9 0 R 10 0 R]"} >>`,
    secondPage
      ? `<< /Type /Page /Parent 2 0 R /Resources ${secondPage} /Contents 9 0 R >>`
      : "null",
    `<< ${font} /Helvetica >>`,
    stream("\xff\x00\x00", image + " /Width 1"),
    secondPage === secondResources ? `<< ${font} /Courier >>` : "null",
    secondPage === secondResources
      ? stream("\x00\xff\x00\x00\x00\xff", image + " /Width 2")
      : "null",
    compressed
      ? stream(
          deflateSync(Buffer.from(content, "latin1")).toString("latin1"),
          "/Filter /FlateDecode",
        )
      : stream(content),
  ];
  if (tail !== undefined) {
    objects.push(stream(tail));
  }

  let pdf = "%PDF-1.7\n%\x80\x81\x82\x83\n";
  const offsets = ["0000000000 65535 f "];
  for (const [index, object] of objects.entries()) {
    offsets.push(String(pdf.length).padStart(10, "0") + " 00000 n ");
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += [
    "xref",
    "0 " + offsets.length,
    ...offsets,
    "trailer",
    `<< /Size ${offsets.length} /Root 1 0 R >>`,
    "startxref",
    String(xref),
    "%%EOF",
  ].join("\n");
  return Buffer.from(pdf, "latin1");
}

function read(
  content: string,
  shape?: Parameters<typeof fixture>[1],
  options?: Parameters<typeof readPdfSourceOperators>[2],
) {
  const reader = new PdfValueReader(fixture(content, shape));
  return readPdfSourceOperators(reader, readPdfLayout(reader), options);
}

function failure(code: string) {
  return { name: "PdfSourceOperatorError", message: code, code };
}

describe("source PDF drawing admission", () => {
  it("checks compressed drawings on each exact page and retains decoded bytes", async () => {
    const content =
      "q 0 20 -20 0 50 50 cm /Im#30 Do Q BT /F#31 12 Tf (Hi) Tj ET\n";
    const result = await read(content, {
      secondPage: secondResources,
      compressed: true,
    });
    expect(result.streams.get(9)).toEqual(new Uint8Array(Buffer.from(content)));
    expect(result.pages.map((page) => page.fonts.get("F1")?.baseFont)).toEqual([
      "Helvetica",
      "Courier",
    ]);
    expect(result.operatorUsage).toMatchObject({
      bytes: 2 * content.length,
      streams: 2,
      operators: 16,
      transforms: 2,
      glyphs: 4,
      imagePixels: 3,
      paintArea: 10_388,
    });
    await expect(read(content, { secondPage: "<< >>" })).rejects.toMatchObject(
      failure(invalid),
    );
  });

  it("admits isolated streams, harmless comments, and printable literal and hex strings", async () => {
    const content = String.raw`% BI ID EI q BT
BT /F1 12 Tf 1 0 0 1 10 20 Tm (Q (BI) \(ok\) \101) Tj 0 -12 Td <417a 20> Tj ET`;
    const result = await read(content + "\n", {
      tail: "q +.5 0 0 1. 0 0 cm /Im0 Do Q\n",
    });
    expect(result.operatorUsage).toMatchObject({ streams: 2, glyphs: 16 });
    await expect(read("", { tail: "q Q\n" })).resolves.toMatchObject({
      operatorUsage: { streams: 2 },
    });
  });

  it.each([
    "BI /W 1 ID invisible EI",
    "1 q Q",
    "1 0 0 1 0 0",
    "q (word) Q",
    "q 1e2 0 0 1 0 0 cm Q",
    "q 1.00001 0 0 1 0 0 cm Q",
    "/F1 Do",
    "BT /Im0 12 Tf ET",
    "/Im#3 Do",
    "/Im#0030 Do",
    "BT (private) Tj ET",
    "BT /F1 0 Tf ET",
    "BT /F1 12 Tf [(private)] TJ ET",
    "BT /F1 12 Tf (A) Tj (B) Tj ET",
    "BT /F1 12 Tf (incomplete",
    "BT /F1 12 Tf <4> Tj ET",
    "BT /F1 12 Tf <80> Tj ET",
    "BT /F1 12 Tf (\\001) Tj ET",
    "BT /F1 12 Tf (\\n) Tj ET",
    "BT q Q ET",
    "BT BT ET ET",
    "BT /F1 12 Tf",
    "q",
    "Q",
    "0 0 1 1 re f",
    "1 0 0 1 0 0 cm",
    "q 1 0 0 0 0 0 cm Q",
    "q 1 1 0 1 0 0 cm Q",
    "% incomplete comment",
  ])(
    "rejects out-of-profile content %# with fixed diagnostics",
    async (content) => {
      await expect(read(content)).rejects.toMatchObject(failure(invalid));
    },
  );

  it.each([
    ["q Q", "BT ET\n"],
    ["q\n", "Q\n"],
    ["BT /F1 12 Tf\n", "(private) Tj ET\n"],
    ["BT /F1 12 Tf (private\n", "text) Tj ET\n"],
    ["1 0 0\n", "1 0 0 cm\n"],
    ["% incomplete comment", "\nq Q\n"],
  ])("requires independently complete streams %#", async (first, tail) => {
    await expect(read(first, { tail })).rejects.toMatchObject(failure(invalid));
  });

  it.each([
    "q 32769 0 0 1 0 0 cm Q",
    "q .001 0 0 1 0 0 cm Q",
    "q 100 0 0 100 0 0 cm 100 0 0 100 0 0 cm Q",
    "q 4096 0 0 4096 0 0 cm BT /F1 144 Tf (Wide) Tj ET Q",
    "q .01 0 0 .01 0 0 cm BT " + "32768 0 Td ".repeat(33) + "ET Q",
    "q ".repeat(17) + "Q ".repeat(17),
    "BT /F1 12 Tf (" + "x".repeat(1_025) + ") Tj ET",
  ])("checks numeric and local work ceilings %#", async (content) => {
    await expect(read(content)).rejects.toMatchObject(failure(limit));
  });

  it("charges repeated drawing and transforms across page and stream occurrences", async () => {
    const content =
      "q 2 0 0 2 0 0 cm /Im0 Do /Im0 Do Q BT /F1 12 Tf (X) Tj ET\n";
    const shape = { secondPage: secondResources };
    const result = await read(content, shape);
    expect(result.operatorUsage.imagePixels).toBe(6);
    type Budget = keyof typeof result.operatorUsage;
    for (const key of Object.keys(result.operatorUsage) as Budget[]) {
      const used = result.operatorUsage[key];
      await expect(
        read(content, shape, { operatorLimits: { [key]: used } }),
      ).resolves.toMatchObject({
        operatorUsage: { [key]: used },
      });
      await expect(
        read(content, shape, { operatorLimits: { [key]: used - 1 } }),
      ).rejects.toMatchObject(failure(limit));
    }
    await expect(
      read("q Q\n", { tail: "q Q\n" }, { operatorLimits: { operators: 3 } }),
    ).rejects.toMatchObject(failure(limit));
  });
});
