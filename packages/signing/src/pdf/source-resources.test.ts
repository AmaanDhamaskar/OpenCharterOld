// SPDX-License-Identifier: AGPL-3.0-or-later

import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readPdfLayout } from "./layout.ts";
import { readPdfSourceResources } from "./source-resources.ts";
import { PdfValueReader } from "./values.ts";

const invalidResource = "invalid_pdf_source_resources";
const resourceLimit = "pdf_source_resource_limit";
const invalidStructure = "invalid_pdf_source_structure";
const invalidLayout = "invalid_pdf_layout";
const invalidStream = "invalid_pdf_stream";
const streamLimit = "pdf_stream_limit";

const errorNames: Record<string, string> = {
  [invalidResource]: "PdfSourceResourceError",
  [resourceLimit]: "PdfSourceResourceError",
  [invalidStructure]: "PdfSourceStructureError",
  [invalidLayout]: "PdfLayoutError",
  [invalidStream]: "PdfStreamError",
  [streamLimit]: "PdfStreamError",
};

const catalog = "<< /Type /Catalog /Pages 2 0 R >>";
const type1 = "/Subtype /Type1 /Encoding /WinAnsiEncoding";
const imageKeys = "/Subtype /Image /BitsPerComponent 8 /ColorSpace /DeviceRGB";
const text = "BT /F1 12 Tf (Synthetic) Tj ET";

function stream(payload: string | Uint8Array, entries = "") {
  const bytes =
    typeof payload === "string"
      ? payload
      : Buffer.from(payload).toString("latin1");
  return (
    "<< /Length " +
    bytes.length +
    " " +
    entries +
    " >>\nstream\n" +
    bytes +
    "\nendstream"
  );
}

function image(
  payload: string | Uint8Array,
  width = 1,
  height = 1,
  extra = "",
) {
  return stream(
    payload,
    imageKeys + " /Width " + width + " /Height " + height + " " + extra,
  );
}

const objects: Record<number, string> = {
  1: catalog,
  2: "<< /Type /Pages /Count 4 /Kids [5 0 R 4 0 R] /MediaBox [0 0 100 100] /Resources 12 0 R >>",
  3: "<< /Type /Page /Parent 4 0 R /Contents 11 0 R >>",
  4: "<< /Type /Pages /Count 2 /Parent 2 0 R /Kids [7 0 R 3 0 R] /Resources << /Font << /F1 14 0 R >> /XObject << /Im0 16 0 R >> >> >>",
  5: "<< /Type /Pages /Count 2 /Parent 2 0 R /Kids [6 0 R 8 0 R] >>",
  6: "<< /Type /Page /Parent 5 0 R /Contents [9 0 R 10 0 R] >>",
  7: "<< /Type /Page /Parent 4 0 R >>",
  8: "<< /Type /Page /Parent 5 0 R /Contents 9 0 R >>",
  9: stream("q Q"),
  10: stream(text),
  11: "[10 0 R 9 0 R]",
  12: "<< /Font 13 0 R /XObject << /Im#30 15 0 R /Alias 15 0 R >> /ProcSet [/PDF /Text /ImageC] >>",
  13: "<< /F1 << " + type1 + " /BaseFont /Helvetica >> >>",
  14: "<< /Type /Font " + type1 + " /BaseFont /Times-Roman >>",
  15: image("\x80\x00\xff"),
  16: image(
    deflateSync(Uint8Array.of(255, 0, 0, 0, 255, 0)),
    2,
    1,
    "/Filter [/FlateDecode]",
  ),
};

function fixture(bodies: Record<number, string>) {
  let pdf = "%PDF-1.7\n%\x80\x81\x82\x83\n";
  const offsets = ["0000000000 65535 f "];
  for (const number of Object.keys(bodies).map(Number).reverse()) {
    offsets[number] = String(pdf.length).padStart(10, "0") + " 00000 n ";
    pdf += number + " 0 obj\n" + bodies[number] + "\nendobj\n";
  }
  const xrefStart = pdf.length;
  pdf += [
    "xref",
    "0 " + offsets.length,
    ...offsets,
    "trailer",
    "<< /Size " + offsets.length + " /Root 1 0 R >>",
    "startxref",
    String(xrefStart),
    "%%EOF",
  ].join("\n");
  return Buffer.from(pdf, "latin1");
}

async function read(
  bodies = objects,
  options?: Parameters<typeof readPdfSourceResources>[2],
) {
  const reader = new PdfValueReader(fixture(bodies));
  return readPdfSourceResources(reader, readPdfLayout(reader), options);
}

async function fixedFailure(pending: ReturnType<typeof read>, code: string) {
  await expect(pending).rejects.toMatchObject({
    code,
    name: errorNames[code],
    message: code,
  });
}

function inheritedPages(count: number, resources: string, content = "") {
  const pageBodies = Array.from(
    { length: count },
    () => "<< /Type /Page /Parent 2 0 R " + content + " >>",
  );
  const children = pageBodies.map((_, i) => i + 3 + " 0 R").join(" ");
  return {
    1: catalog,
    2:
      "<< /Type /Pages /MediaBox [0 0 100 100] /Count " +
      count +
      " /Kids [" +
      children +
      "] " +
      resources +
      " >>",
    ...Object.fromEntries(pageBodies.map((body, i) => [i + 3, body])),
  };
}

describe("unsigned PDF source resource accounting", () => {
  it("binds contents and page-local resources in Kids order", async () => {
    const { pages, streams, usage } = await read();
    expect(
      pages.map(({ page }) => [page.objectNumber, page.generation]),
    ).toEqual([
      [6, 0],
      [8, 0],
      [7, 0],
      [3, 0],
    ]);
    expect(pages.map(({ contentStreamIds }) => contentStreamIds)).toEqual([
      [9, 10],
      [9],
      [],
      [10, 9],
    ]);
    expect(pages.map(({ fonts }) => [...fonts])).toEqual([
      [
        [
          "F1",
          {
            baseFont: "Helvetica",
            encoding: "WinAnsiEncoding",
            objectNumber: 0,
          },
        ],
      ],
      [
        [
          "F1",
          {
            baseFont: "Helvetica",
            encoding: "WinAnsiEncoding",
            objectNumber: 0,
          },
        ],
      ],
      [
        [
          "F1",
          {
            baseFont: "Times-Roman",
            encoding: "WinAnsiEncoding",
            objectNumber: 14,
          },
        ],
      ],
      [
        [
          "F1",
          {
            baseFont: "Times-Roman",
            encoding: "WinAnsiEncoding",
            objectNumber: 14,
          },
        ],
      ],
    ]);
    expect(pages.map(({ images }) => [...images.keys()])).toEqual([
      ["Im0", "Alias"],
      ["Im0", "Alias"],
      ["Im0"],
      ["Im0"],
    ]);
    expect(pages[0].images.get("Im0")).toEqual({
      objectNumber: 15,
      width: 1,
      height: 1,
      pixels: 1,
    });
    expect(pages[0].images.get("Alias")).toBe(pages[1].images.get("Im0"));
    expect(pages[2].images.get("Im0")).toEqual({
      objectNumber: 16,
      width: 2,
      height: 1,
      pixels: 2,
    });
    expect(streams).toEqual(
      new Map([
        [9, Uint8Array.from(Buffer.from("q Q"))],
        [10, Uint8Array.from(Buffer.from(text))],
        [15, Uint8Array.of(128, 0, 255)],
        [16, Uint8Array.of(255, 0, 0, 0, 255, 0)],
      ]),
    );
    expect(usage).toMatchObject({
      imagePixels: 3,
      pageImagePixels: 8,
      pageContentBytes: 9 + 2 * text.length,
      streams: { streams: 4, decodedBytes: 12 + text.length },
    });
  });

  it("accounts for resources overridden at every descendant", async () => {
    const shadowed = {
      ...objects,
      5: objects[5].replace(">>", "/Resources << >> >>"),
    };
    const { pages, streams, usage } = await read(shadowed);
    expect(pages[0].images.size).toBe(0);
    expect(pages[0].fonts.size).toBe(0);
    expect(streams.get(15)).toEqual(Uint8Array.of(128, 0, 255));
    expect(usage).toMatchObject({ imagePixels: 3, pageImagePixels: 4 });

    await fixedFailure(
      read({ ...shadowed, 15: image("\x00\x01") }),
      invalidResource,
    );
    await fixedFailure(
      read({
        ...shadowed,
        13: objects[13].replace("/Helvetica", "/UnknownFont"),
      }),
      invalidResource,
    );
  });

  it("accepts blanks, empty streams and separate namespaces", async () => {
    const { pages, streams } = await read({
      ...inheritedPages(3, ""),
      3: "<< /Type /Page /Parent 2 0 R /Contents [] >>",
      4: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R /Resources << /Font << /R 8 0 R >> /XObject 9 0 R >> >>",
      6: stream(""),
      7: image("\x00".repeat(4096 * 3), 4096),
      8: "<< " + type1 + " /BaseFont /Courier >>",
      9: "<< /R 7 0 R >>",
    });
    expect(pages.map(({ contentStreamIds }) => contentStreamIds)).toEqual([
      [],
      [6],
      [],
    ]);
    expect(pages[1].images.get("R")?.width).toBe(4096);
    expect(pages[1].fonts.get("R")?.baseFont).toBe("Courier");
    expect(streams.get(6)?.length).toBe(0);
  });

  it.each([
    [
      "unknown font",
      14,
      objects[14].replace("/Times-Roman", "/SyntheticProbe"),
    ],
    [
      "missing font encoding",
      14,
      objects[14].replace("/Encoding /WinAnsiEncoding", ""),
    ],
    [
      "different font encoding",
      14,
      objects[14].replace("/WinAnsiEncoding", "/MacRomanEncoding"),
    ],
    ["non-Type1 font", 14, objects[14].replace("/Type1", "/TrueType")],
    [
      "embedded font descriptor",
      14,
      objects[14].replace(">>", "/FontDescriptor << >> >>"),
      invalidStructure,
    ],
    [
      "Type3 code",
      14,
      objects[14].replace("/Type1", "/Type3"),
      invalidStructure,
    ],
    ["non-image subtype", 15, objects[15].replace("/Image", "/SyntheticProbe")],
    ["missing image subtype", 15, objects[15].replace("/Subtype /Image", "")],
    ["non-RGB samples", 15, objects[15].replace("/DeviceRGB", "/DeviceGray")],
    [
      "non-8-bit samples",
      15,
      objects[15].replace("PerComponent 8", "PerComponent 16"),
    ],
    ["zero image dimension", 15, image("abc", 0)],
    [
      "real image dimension",
      15,
      image("abc").replace("/Width 1", "/Width 1.0"),
      invalidStructure,
    ],
    [
      "indirect image dimension",
      15,
      image("abc").replace("/Width 1", "/Width 11 0 R"),
      invalidStructure,
    ],
    ["image mask", 15, image("abc", 1, 1, "/ImageMask true"), invalidStructure],
    ["soft mask", 15, image("abc", 1, 1, "/SMask 16 0 R"), invalidStructure],
    [
      "image interpolation",
      15,
      image("abc", 1, 1, "/Interpolate true"),
      invalidStructure,
    ],
    [
      "Form XObject",
      15,
      objects[15].replace("/Image", "/Form"),
      invalidStructure,
    ],
    [
      "external image stream",
      15,
      image("abc", 1, 1, "/F (SyntheticProbe)"),
      invalidLayout,
    ],
    [
      "unexpected resource category",
      12,
      objects[12].replace(/^<</, "<< /Pattern << >> "),
      invalidStructure,
    ],
    [
      "unexpected content stream key",
      9,
      stream("q Q", "/SyntheticProbe 1"),
      invalidStructure,
    ],
    [
      "unsupported predictor",
      15,
      image("abc", 1, 1, "/DecodeParms null"),
      invalidStream,
    ],
    ["short RGB sample buffer", 15, image("\x00\x80")],
    ["long RGB sample buffer", 15, image("\x00\x80\xff\x01")],
    [
      "short decoded RGB buffer",
      15,
      image(deflateSync("ab"), 1, 1, "/Filter /FlateDecode"),
    ],
    ["height overflow", 15, image("abc", 1, 4097), resourceLimit],
    [
      "single image pixel overflow",
      15,
      image("abc", 4001, 4000),
      resourceLimit,
    ],
    [
      "single image sample byte overflow",
      15,
      image("abc", 4096, 2048),
      resourceLimit,
    ],
  ] as const)(
    "rejects %s with a fixed code",
    async (_label, number, body, code: string = invalidResource) => {
      await fixedFailure(read({ ...objects, [number]: body }), code);
    },
  );

  it.each([
    [
      "missing stream reference",
      { ...objects, 12: objects[12].replace("15 0 R", "99 0 R") },
      invalidLayout,
    ],
    [
      "short declared length",
      { ...objects, 15: objects[15].replace("/Length 3", "/Length 2") },
      invalidLayout,
    ],
    [
      "long declared length",
      { ...objects, 15: objects[15].replace("/Length 3", "/Length 4") },
      invalidLayout,
    ],
    [
      "orphan content stream",
      { ...objects, 17: stream("q Q") },
      invalidResource,
    ],
    ["orphan image stream", { ...objects, 17: image("abc") }, invalidResource],
    [
      "contents also used as image",
      { ...objects, 12: objects[12].replace("/Alias 15 0 R", "/Alias 9 0 R") },
      invalidStructure,
    ],
    [
      "reference alias chain",
      {
        ...objects,
        12: objects[12].replace("/Alias 15 0 R", "/Alias 17 0 R"),
        17: "15 0 R",
      },
      invalidStructure,
    ],
    [
      "cyclic resource map",
      { ...objects, 12: objects[12].replace("/Font 13 0 R", "/Font 12 0 R") },
      invalidStructure,
    ],
    ["cyclic contents array", { ...objects, 11: "[11 0 R]" }, invalidStructure],
    [
      "duplicate decoded name",
      { ...objects, 12: objects[12].replace("/Alias", "/Im0") },
      invalidLayout,
    ],
  ] as const)("rejects %s", async (_label, bodies, code) => {
    await fixedFailure(read(bodies), code);
  });

  it("refuses a layout from a separate reader snapshot", async () => {
    const pdf = fixture(objects);
    const layout = readPdfLayout(new PdfValueReader(pdf));
    await fixedFailure(
      readPdfSourceResources(new PdfValueReader(pdf), layout),
      invalidResource,
    );
  });

  it("bounds cumulative declared image pixels", async () => {
    const bodies = {
      ...inheritedPages(
        1,
        "/Resources << /XObject << /A 4 0 R /B 5 0 R /C 6 0 R /D 7 0 R >> >>",
      ),
      4: image("abc", 2000, 2050),
      5: image("abc", 2000, 2050),
      6: image("abc", 2000, 2050),
      7: image("abc", 2000, 2050),
    };
    await fixedFailure(read(bodies), resourceLimit);
  });

  it("charges page bindings for shared images at the cutoff", async () => {
    const payload = image(
      deflateSync(Buffer.alloc(3_000_000)),
      1000,
      1000,
      "/Filter /FlateDecode",
    );
    function withSharedImage(pages: number) {
      return {
        ...inheritedPages(
          pages,
          "/Resources << /XObject << /I " + (pages + 3) + " 0 R >> >>",
        ),
        [pages + 3]: payload,
      };
    }
    const { usage } = await read(withSharedImage(32));
    expect(usage).toMatchObject({
      imagePixels: 1_000_000,
      pageImagePixels: 32_000_000,
    });
    await fixedFailure(read(withSharedImage(33)), resourceLimit);
  });

  it("charges content bytes per occurrence at the cutoff", async () => {
    const oneMiB = 1024 * 1024;
    const payload = stream(
      deflateSync(Buffer.alloc(oneMiB, 32)),
      "/Filter /FlateDecode",
    );
    function withSharedContents(count: number) {
      return {
        ...inheritedPages(1, "", "/Contents [" + "4 0 R ".repeat(count) + "]"),
        4: payload,
      };
    }
    const { pages, usage } = await read(withSharedContents(32));
    expect(pages[0].contentStreamIds).toEqual(Array<number>(32).fill(4));
    expect(usage.pageContentBytes).toBe(32 * oneMiB);
    expect(usage.streams.decodedBytes).toBe(oneMiB);
    await fixedFailure(read(withSharedContents(33)), resourceLimit);
  });

  it("charges inherited resource names on every effective page", async () => {
    const fonts = Array.from(
      { length: 512 },
      (_, i) => "/F" + i + " 68 0 R",
    ).join(" ");
    const resources = "/Resources << /Font << " + fonts + " >> >>";
    const bodies = {
      ...inheritedPages(65, resources),
      68: "<< /BaseFont /Courier " + type1 + " >>",
    };
    await fixedFailure(read(bodies), resourceLimit);
  });

  it("applies T50 aggregate decoded byte ceilings", async () => {
    await fixedFailure(
      read(objects, { limits: { decodedBytes: text.length + 11 } }),
      streamLimit,
    );
  });
});
