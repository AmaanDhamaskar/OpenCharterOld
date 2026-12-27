// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { readPdfLayout } from "./layout.ts";
import {
  PdfSourceStructureError,
  readPdfSourceStructure,
} from "./source-structure.ts";
import { PdfValueReader } from "./values.ts";

const opaque = "\x00\xff\n<< /Type /Sig /OpenAction /JavaScript >>\nendstream";

function stream(payload: string, entries = ""): string {
  return (
    "<< /Length " +
    payload.length +
    entries +
    " >>\nstream\n" +
    payload +
    "\nendstream"
  );
}

const objects: Record<number, string> = {
  1: "<< /Type /Cata#6cog /Pa#67es 2 0 R >>",
  2: "<< /Type /Pages /Count 3 /Kids [5 0 R 4 0 R] /MediaBox 9 0 R /Resources 11 0 R >>",
  3: "<< /Type /Page /Parent 4 0 R /Rotate 90 /UserUnit 1 /Contents 12 0 R >>",
  4: "<< /Type /Pages /Count 2 /Parent 2 0 R /Kids [8 0 R 3 0 R] /CropBox 10 0 R /Resources << /Font 13 0 R >> >>",
  5: "<< /Type /Pages /Count 1 /Parent 2 0 R /Kids [6 0 R] >>",
  6: "<< /Type /P#61ge /Parent 5 0 R /Contents 7 0 R >>",
  7: stream("q Q"),
  8: "<< /Type /Page /Parent 4 0 R >>",
  9: "[0 0 100 120]",
  10: "[5 10 80 100]",
  11: "<< /Font 13 0 R /XO#62ject << /Img0 15 0 R >> /ProcSet [/PDF /Text /ImageC] >>",
  12: "[7 0 R 16 0 R]",
  13: "<< /F1 14 0 R >>",
  14: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  15: stream(
    "\x00\x80\xff",
    " /Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB",
  ),
  16: stream("BT /F1 12 Tf (Synthetic) Tj ET"),
  17: "<< /Title (Synthetic /AcroForm /ByteRange /GoToR) /Author 18 0 R /Trapped /Unknown >>",
  18: "<2F4A617661536372697074>",
};

function layout(bodies = objects, info = " /Info 17 0 R") {
  let text = "%PDF-1.7\n%\x80\x81\x82\x83\n";
  const offsets = [0];
  for (const number of Object.keys(bodies).map(Number).reverse()) {
    offsets[number] = text.length;
    text += number + " 0 obj\n" + bodies[number] + "\nendobj\n";
  }
  const xrefStart = text.length;
  text += [
    "xref",
    "0 " + offsets.length,
    "0000000000 65535 f ",
    ...offsets.slice(1).map((n) => String(n).padStart(10, "0") + " 00000 n "),
    "trailer",
    "<< /Size " + offsets.length + " /Root 1 0 R" + info + " >>",
    "startxref",
    String(xrefStart),
    "%%EOF",
  ].join("\n");
  return readPdfLayout(
    new PdfValueReader(Uint8Array.from(text, (char) => char.charCodeAt(0))),
  );
}

function added(number: number, entries: string) {
  return {
    ...objects,
    [number]: objects[number].replace(/^<</, "<< " + entries),
  };
}

function expectFailure(
  bodies: Record<number, string>,
  code: PdfSourceStructureError["code"] = "invalid_pdf_source_structure",
  info?: string,
) {
  const validated = layout(bodies, info);
  expect(() => readPdfSourceStructure(validated)).toThrow(
    expect.objectContaining({
      name: "PdfSourceStructureError",
      code,
      message: code,
    }),
  );
}

describe("unsigned PDF source structure", () => {
  it("preserves page order and inheritance in a static source", () => {
    const validated = layout();
    const result = readPdfSourceStructure(validated);

    expect(Object.keys(result)).toEqual(["pages"]);
    const pageIds = result.pages.map(({ objectNumber }) => objectNumber);
    expect(pageIds).toEqual([6, 8, 3]);
    expect(result.pages[0].resources).toMatchObject({
      kind: "reference",
      objectNumber: 11,
    });
    expect(result.pages[1].resources?.kind).toBe("dictionary");
    expect(result.pages[2].cropBox).toMatchObject({
      kind: "reference",
      objectNumber: 10,
    });
  });

  it("allows blank pages, omitted Info, and unclaimed opaque streams", () => {
    const bodies = {
      ...objects,
      6: "<< /Type /Page /Parent 5 0 R /Contents [] >>",
      7: stream(opaque),
      16: stream(opaque, " /Filter /FlateDecode /DecodeParms null"),
      17: "null",
      19: stream(opaque),
    };
    expect(readPdfSourceStructure(layout(bodies, "")).pages).toHaveLength(3);
  });

  it.each([
    ["action", 1, "/OpenAction << /S /JavaScript /JS (Probe) >> "],
    ["escaped action", 1, "/Open#41ction 18 0 R "],
    ["script names tree", 1, "/Names << /JavaScript << >> >> "],
    ["viewer preferences", 1, "/ViewerPreferences << >> "],
    ["version override", 1, "/Version /1.4 "],
    ["catalog layout", 1, "/PageLayout /SinglePage "],
    ["optional content", 1, "/OCProperties << >> "],
    ["embedded metadata", 1, "/Metadata 7 0 R "],
    ["page viewer group", 8, "/Group << /S /Transparency >> "],
    ["branch additional action", 5, "/AA << >> "],
    ["empty signature field", 1, "/AcroForm << /Fields [<< /F#54 /Sig >>] >> "],
    ["prototype name in a catalog", 1, "/__proto__ << >> "],
  ] as const)("rejects %s", (_case, number, entries) => {
    expectFailure(added(number, entries));
  });

  it.each([
    [1, "/AA 19 0 R ", "<< /S /URI >>"],
    [1, "/AF [19 0 R] ", "<< /Type /Filespec >>"],
    [8, "/Annots [19 0 R] ", "<< /Type /Annot /Subtype /RichMedia >>"],
    [1, "/Perms << /DocMDP 19 0 R >> ", "<< /Type /Sig >>"],
  ] as const)("rejects indirect features on object %s", (number, key, body) => {
    expectFailure({ ...added(number, key), 19: body });
  });

  it.each([
    ["alternate catalog", "<< /Type /Catalog /Pages 2 0 R >>"],
    ["nested alternate catalog", "[<< /Type /C#61talog /Pages 2 0 R >>]"],
    ["timestamp", "<< /Ty#70e /DocTimeStamp /Contents <> >>"],
    ["signature", "<< /Type /S#69g /ByteRange [0 1 2 3] /Contents <> >>"],
    ["untyped signature field", "<< /F#54 /Sig >>"],
    ["nested annotation", "[[<< /Type /Annot /Subtype /Screen >>]]"],
    ["nested script", "[<< /Nested [<< /S /JavaScript /J#53 (Probe) >>] >>]"],
    ["external reference", "<< /Ref << /F (Synthetic.pdf) >> >>"],
    ["external file", "<< /Type /Filespec /F (Synthetic.pdf) >>"],
    ["catalog alias", "1 0 R"],
    ["nested catalog alias", "[1 0 R]"],
    ["detached stream instructions", stream("q Q", " /A << /S /URI >>")],
  ] as const)("rejects an unreferenced %s", (_case, body) => {
    expectFailure({ ...objects, 19: body });
  });

  it.each([
    ["another page as contents", added(8, "/Contents 3 0 R ")],
    ["inline contents array with a dictionary", added(8, "/Contents [<< >>] ")],
    ["image also used as contents", added(8, "/Contents 15 0 R ")],
    ["stream as a resource map", added(8, "/Resources 7 0 R ")],
    ["font map as an image map", added(8, "/Resources << /XObject 13 0 R >> ")],
    ["forbidden override", added(8, "/Resources << /Properties << >> >> ")],
    ["wrong metadata value kind", { ...objects, 18: "[/Author]" }],
    [
      "metadata alias chain",
      { ...objects, 18: "19 0 R", 19: "20 0 R", 20: "(Probe)" },
    ],
    ["cyclic content alias", { ...objects, 12: "[19 0 R]", 19: "12 0 R" }],
    ["action in an inherited font", added(14, "/AA << /S /JavaScript >> ")],
    ["interactive metadata entry", added(17, "/A 14 0 R ")],
    [
      "escaped file reference in an image",
      { ...objects, 15: stream("q Q", " /Subtype /Image /R#65f << >>") },
    ],
    [
      "indirect active subtype",
      {
        ...objects,
        15: stream("q Q", " /Subtype 19 0 R"),
        19: "/R#69chMedia",
      },
    ],
    [
      "nested decode parameter",
      {
        ...objects,
        16: stream("q Q", " /DecodeParms << /Columns << /S /JavaScript >> >>"),
      },
    ],
  ] as const)("rejects %s", (_case, bodies) => {
    expectFailure(bodies);
  });

  it("rejects using the catalog as the Info dictionary", () => {
    expectFailure(objects, undefined, " /Info 1 0 R");
  });

  it("checks a shared resource target once across repeated references", () => {
    const names = Array.from({ length: 4_000 }, (_, n) => `/F${n} 14 0 R`);
    const fontNames = "<< " + names.join(" ") + " >>";
    const bodies = {
      ...objects,
      4: objects[4].replace("/Font 13 0 R", "/Font " + fontNames),
      13: fontNames,
    };
    expect(readPdfSourceStructure(layout(bodies)).pages).toHaveLength(3);
  });

  it("bounds visits to unreferenced values", () => {
    const bodies = { ...objects };
    const array = "[" + "0 ".repeat(4_096) + "]";
    for (let number = 19; number <= 25; number += 1) {
      bodies[number] = array;
    }
    expect(readPdfSourceStructure(layout(bodies)).pages).toHaveLength(3);
    expectFailure({ ...bodies, 26: array }, "pdf_source_structure_limit");
  });

  it("uses fixed errors for page-tree failures and limits", () => {
    const wrongCount = objects[2].replace("/Count 3", "/Count 4");
    expectFailure({ ...objects, 2: wrongCount });
    expectFailure(
      { ...objects, 2: objects[2].replace("/Count 3", "/Count 129") },
      "pdf_source_structure_limit",
    );
  });
});
