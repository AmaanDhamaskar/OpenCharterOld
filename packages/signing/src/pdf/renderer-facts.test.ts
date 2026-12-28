// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { readPdfGeometrySet } from "./page-geometry.ts";
import { checkPdfRendererFacts } from "./renderer-facts.ts";
import { PdfValueReader } from "./values.ts";

const profileSha256 = "ab".repeat(32);
const failure = { success: false, code: "processing_unavailable" };

type Box = readonly [number, number, number, number];
type Page = {
  media?: Box;
  crop?: Box;
  window?: Box;
  clip?: Box;
  rotation?: number;
  width?: number;
  height?: number;
};

const defaultBox: Box = [0, 0, 10, 10];

function sourcePdf(pageEntries: readonly string[]) {
  const kids = pageEntries.map((_, index) => `${index + 3} 0 R`).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pageEntries.length} /Kids [${kids}] /MediaBox [0 0 10 10] >>`,
    ...pageEntries.map(
      (entries) => `<< /Type /Page /Parent 2 0 R ${entries} >>`,
    ),
  ];
  let text = "%PDF-1.7\n";
  const rows = ["0000000000 65535 f "];
  for (const [index, object] of objects.entries()) {
    rows.push(String(text.length).padStart(10, "0") + " 00000 n ");
    text += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  return Buffer.from(
    text +
      [
        "xref",
        `0 ${rows.length}`,
        ...rows,
        "trailer",
        `<< /Size ${rows.length} /Root 1 0 R >>`,
        "startxref",
        String(text.length),
        "%%EOF",
      ].join("\n"),
  );
}

function trustedInputs(specs: readonly (readonly string[])[] = [[""]]) {
  const projections = [];
  const documents = [];
  for (const [index, pageEntries] of specs.entries()) {
    const bytes = sourcePdf(pageEntries);
    const geometry = readPdfGeometrySet([new PdfValueReader(bytes)]);
    const { pages } = geometry.documents[0];
    const suffix = String(index).padStart(12, "0");
    const documentId = `ad127000-0000-4000-8000-${suffix}`;
    const documentVersionId = documentId.replace("ad127000", "be127000");
    projections.push({
      documentId,
      documentVersionId,
      byteLength: bytes.length,
      pageCount: pages.length,
    });
    documents.push({
      documentId,
      documentVersionId,
      sourceSha256: createHash("sha256").update(bytes).digest("hex"),
      pages,
    });
  }
  return {
    profileSha256,
    projection: { mode: "standard", stage: "input", documents: projections },
    documents,
  };
}

// Independent writer. The fields follow the documented order, and it imports
// neither offsets nor constants from the production reader.
function writeFrame(
  trusted: ReturnType<typeof trustedInputs>,
  observations = trusted.documents.map(({ pages }) =>
    pages.map((): Page => ({})),
  ),
) {
  const pieces: Buffer[] = [];
  const binary = (value: string) => pieces.push(Buffer.from(value, "hex"));
  const u8 = (value: number) => pieces.push(Buffer.from([value]));
  function u16(value: number) {
    const bytes = Buffer.alloc(2);
    bytes.writeUInt16BE(value);
    pieces.push(bytes);
  }
  function u32(value: number) {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(value);
    pieces.push(bytes);
  }
  function real(value: number) {
    const bytes = Buffer.alloc(8);
    bytes.writeDoubleBE(value);
    pieces.push(bytes);
  }
  binary("4f43504641435400");
  u16(1);
  binary(profileSha256);
  u8(observations.length);
  for (const [slot, pages] of observations.entries()) {
    u8(slot);
    u32(trusted.projection.documents[slot].byteLength);
    binary(trusted.documents[slot].sourceSha256);
    u16(pages.length);
    for (const [index, page] of pages.entries()) {
      const {
        media = defaultBox,
        crop = media,
        window = crop,
        clip,
        rotation = 0,
        width = 20,
        height = 20,
      } = page;
      u16(index + 1);
      u16(index + 3);
      u16(0);
      u16(rotation);
      for (const box of [media, crop, window, clip ?? [0, 0, 0, 0]]) {
        box.forEach(real);
      }
      [2, 0, 0, -2, 0, 20, width, height].forEach(real);
      [0, 0, width, height].forEach(u32);
      u16(width);
      u16(height);
      u8(clip ? 7 : 3);
    }
  }
  return Buffer.concat(pieces);
}

function requireFacts(
  frame: Uint8Array,
  trusted: ReturnType<typeof trustedInputs>,
) {
  const result = checkPdfRendererFacts(frame, trusted);
  if (!result.success) {
    throw new Error("Synthetic renderer facts were rejected");
  }
  return result;
}

const firstPage = 82;

it("checks an independently laid out frame at a nonzero buffer offset", () => {
  const trusted = trustedInputs();
  const [{ byteLength }] = trusted.projection.documents;
  const [{ sourceSha256 }] = trusted.documents;
  const box =
    "0000000000000000000000000000000040240000000000004024000000000000";
  const matrix =
    "400000000000000000000000000000000000000000000000c00000000000000000000000000000004034000000000000";
  const wire = [
    "4f435046414354000001",
    profileSha256,
    "0100",
    byteLength.toString(16).padStart(8, "0"),
    sourceSha256,
    "00010001000300000000",
    box,
    box,
    box,
    "00".repeat(32),
    matrix,
    "40340000000000004034000000000000",
    "00000000000000000000001400000014",
    "0014001403",
  ].join("");
  const bytes = Buffer.from("ffee" + wire + "aa", "hex").subarray(2, -1);
  expect(bytes).toHaveLength(303);

  const facts = requireFacts(bytes, trusted);
  expect(facts).toMatchObject({
    profileSha256,
    totalPixels: 400,
    totalRgbBytes: 1_200,
    documents: [
      {
        slot: 0,
        sourceByteLength: byteLength,
        sourceSha256,
        pages: [
          {
            ordinal: 1,
            objectNumber: 3,
            generation: 0,
            rotation: 0,
            pixelWidth: 20,
            pixelHeight: 20,
            flags: 3,
            clipBits: [0n, 0n, 0n, 0n],
            matrixBits: [
              0x4000000000000000n,
              0n,
              0n,
              0xc000000000000000n,
              0n,
              0x4034000000000000n,
            ],
          },
        ],
      },
    ],
  });
});

it("compares every rotated page and the visible intersection in source order", () => {
  const trusted = trustedInputs([
    ["/CropBox [4 0 12 10]", "/CropBox [4 0 12 10] /Rotate -270"],
    [
      "/MediaBox [10 -10 24 0] /Rotate 180",
      "/MediaBox [10 -10 24 0] /Rotate 270",
    ],
  ]);
  const crop: Box = [4, 0, 10, 10];
  const shifted: Box = [10, -10, 24, 0];
  const frame = writeFrame(trusted, [
    [
      { crop, width: 12, height: 20 },
      { crop, clip: crop, rotation: 90, width: 20, height: 12 },
    ],
    [
      { media: shifted, rotation: 180, width: 28, height: 20 },
      { media: shifted, rotation: 270, width: 20, height: 28 },
    ],
  ]);
  const facts = requireFacts(frame, trusted);
  const rotations = facts.documents.map(({ pages }) =>
    pages.map((page) => page.rotation),
  );
  expect(rotations).toEqual([
    [0, 90],
    [180, 270],
  ]);
  expect(facts.totalRgbBytes).toBe(4_800);

  // A pure translation can leave the renderer dimensions unchanged.
  const shiftedLeft = 43 + 39 + 2 * 221 + 39 + 8;
  const translated = Buffer.from(frame);
  translated.writeDoubleBE(11, shiftedLeft);
  translated.writeDoubleBE(25, shiftedLeft + 16);
  expect(checkPdfRendererFacts(translated, trusted)).toEqual(failure);
});

it("rejects a wider-crop substitution even when the frame claims the right dimensions", () => {
  const trusted = trustedInputs([["/CropBox [1 0 12 10]"]]);
  const substituted = writeFrame(trusted, [[{ width: 18 }]]);
  expect(checkPdfRendererFacts(substituted, trusted)).toEqual(failure);
  const correct = writeFrame(trusted, [[{ crop: [1, 0, 10, 10], width: 18 }]]);
  expect(checkPdfRendererFacts(correct, trusted).success).toBe(true);
});

it("rejects page identity swaps, duplicates and a change in ordered source versions", () => {
  const trusted = trustedInputs([["", ""], ["/Rotate 180"]]);
  const frame = writeFrame(trusted, [[{}, {}], [{ rotation: 180 }]]);
  const swappedPages = Buffer.from(frame);
  swappedPages.writeUInt16BE(4, firstPage + 2);
  swappedPages.writeUInt16BE(3, firstPage + 221 + 2);
  expect(checkPdfRendererFacts(swappedPages, trusted)).toEqual(failure);
  const duplicatePage = Buffer.from(frame);
  duplicatePage.writeUInt16BE(3, firstPage + 221 + 2);
  expect(checkPdfRendererFacts(duplicatePage, trusted)).toEqual(failure);

  const reordered = [...trusted.documents].reverse();
  const wrongOrder = { ...trusted, documents: reordered };
  expect(checkPdfRendererFacts(frame, wrongOrder)).toEqual(failure);
  const wrongVersion = {
    ...trusted,
    documents: trusted.documents.map((document) => ({
      ...document,
      documentVersionId: document.documentId,
    })),
  };
  expect(checkPdfRendererFacts(frame, wrongVersion)).toEqual(failure);
});

it("retains signed zero and same-cell neighbors for separate token replay", () => {
  const trusted = trustedInputs([["/MediaBox [-0 0 10 10]"]]);
  const frame = writeFrame(trusted, [[{ media: [-0, 0, 10, 10] }]]);
  const changed = Buffer.from(frame);
  changed.writeDoubleBE(Number.MIN_VALUE, firstPage + 8);
  changed.writeDoubleBE(Number.MIN_VALUE, firstPage + 40);

  const a = requireFacts(frame, trusted).documents[0].pages[0];
  const b = requireFacts(changed, trusted).documents[0].pages[0];
  expect(a.mediaBits[0]).toBe(0x8000000000000000n);
  expect(a.cropBits[0]).toBe(0x8000000000000000n);
  expect(b.mediaBits[0]).toBe(1n);
  expect(b.cropBits[0]).toBe(1n);

  // The same-cell change can still break the binary CLI's ceil.
  frame.writeBigUInt64BE(0x4024000000000001n, firstPage + 56);
  expect(checkPdfRendererFacts(frame, trusted)).toEqual(failure);
});

it.each([
  [0.007812, 0.0078125, 20],
  [-0.007812, -0.0078125, 21],
])("rejects a representable half-millionth at %s", (endpoint, tie, width) => {
  const trusted = trustedInputs([[`/MediaBox [${endpoint} 0 10 10]`]]);
  const media: Box = [endpoint, 0, 10, 10];
  const frame = writeFrame(trusted, [[{ media, width }]]);
  expect(checkPdfRendererFacts(frame, trusted).success).toBe(true);
  frame.writeDoubleBE(tie, firstPage + 8);
  expect(checkPdfRendererFacts(frame, trusted)).toEqual(failure);
});

it("rejects nonfinite values, out-of-range coordinates and bad rectangle ordering", () => {
  const trusted = trustedInputs([["/MediaBox [32758 -10 32768 0]"]]);
  const box: Box = [32758, -10, 32768, 0];
  const frame = writeFrame(trusted, [[{ media: box, clip: box }]]);
  expect(checkPdfRendererFacts(frame, trusted).success).toBe(true);
  const faults = [
    [8, NaN],
    [24, 32768.00000000001],
    [40, 32768],
    [48, 5],
    [72, -Infinity],
    [104, Infinity],
    [136, -Infinity],
    [184, NaN],
    [192, 19.49],
  ];
  for (const [offset, value] of faults) {
    const bad = Buffer.from(frame);
    bad.writeDoubleBE(value, firstPage + offset);
    expect(checkPdfRendererFacts(bad, trusted)).toEqual(failure);
  }
});

it("checks the clip tag and preserves the draw fields for the later gate", () => {
  const trusted = trustedInputs();
  const missing = writeFrame(trusted);
  const negativeSentinel = Buffer.from(missing);
  negativeSentinel.writeDoubleBE(-0, firstPage + 104);
  expect(checkPdfRendererFacts(negativeSentinel, trusted)).toEqual(failure);

  const explicit = writeFrame(trusted, [[{ clip: defaultBox }]]);
  explicit.writeDoubleBE(-0, firstPage + 104);
  explicit.writeDoubleBE(12, firstPage + 88);
  explicit.writeDoubleBE(42, firstPage + 168);
  const { pages } = requireFacts(explicit, trusted).documents[0];
  expect(pages[0].clipBits[0]).toBe(0x8000000000000000n);
  expect(pages[0].windowBits[2]).toBe(0x4028000000000000n);
  expect(pages[0].matrixBits[4]).toBe(0x4045000000000000n);

  explicit.writeDoubleBE(1, firstPage + 104);
  expect(checkPdfRendererFacts(explicit, trusted)).toEqual(failure);
});

it("checks all headers, slice fields, dimensions, and framing before returning facts", () => {
  const trusted = trustedInputs();
  const frame = writeFrame(trusted);
  const badU16: [number, number][] = [
    [8, 256],
    [80, 0],
    [80, 129],
    [80, 65_535],
    [firstPage, 2],
    [firstPage + 2, 0],
    [firstPage + 2, 16_384],
    [firstPage + 4, 1],
    [firstPage + 6, 45],
    [firstPage + 6, 360],
    [firstPage + 216, 0],
    [firstPage + 218, 4_097],
  ];
  const badU8: [number, number][] = [
    [0, 0],
    [10, 1],
    [42, 0],
    [42, 9],
    [43, 1],
    [48, frame.readUInt8(48) ^ 1],
    [firstPage + 220, 0],
    [firstPage + 220, 1],
    [firstPage + 220, 2],
    [firstPage + 220, 11],
  ];
  const badU32: [number, number][] = [
    [44, 0],
    [44, 8_388_609],
    [44, 0xffffffff],
    [firstPage + 200, 1],
    [firstPage + 204, 1],
    [firstPage + 208, 19],
    [firstPage + 212, 0xffffffff],
  ];
  for (const [faults, write] of [
    [badU8, "writeUInt8"],
    [badU16, "writeUInt16BE"],
    [badU32, "writeUInt32BE"],
  ] as const) {
    for (const [offset, value] of faults) {
      const bad = Buffer.from(frame);
      bad[write](value, offset);
      expect(checkPdfRendererFacts(bad, trusted)).toEqual(failure);
    }
  }
  for (const length of [0, 42, 43, 81, 82, frame.length - 1]) {
    const truncated = frame.subarray(0, length);
    expect(checkPdfRendererFacts(truncated, trusted)).toEqual(failure);
  }
  const trailing = Buffer.concat([frame, Buffer.of(0)]);
  expect(checkPdfRendererFacts(trailing, trusted)).toEqual(failure);
});

it("validates the final slot even after all earlier pages succeeded", () => {
  const trusted = trustedInputs([[""], ["", ""]]);
  const frame = writeFrame(trusted);
  const lastPage = frame.length - 221;
  expect(checkPdfRendererFacts(frame, trusted).success).toBe(true);
  frame.writeUInt8(0, 43 + 39 + 221);
  expect(checkPdfRendererFacts(frame, trusted)).toEqual(failure);
  frame.writeUInt8(1, 43 + 39 + 221);
  frame.writeUInt8(0, lastPage + 220);
  expect(checkPdfRendererFacts(frame, trusted)).toEqual(failure);
});

it("accepts the exact frame cap and rejects overflowing source and page projections", () => {
  const trusted = trustedInputs(
    Array.from({ length: 8 }, () => Array<string>(25).fill("")),
  );
  const frame = writeFrame(trusted);
  expect(frame).toHaveLength(44_555);
  expect(checkPdfRendererFacts(frame, trusted).success).toBe(true);
  const oversizedFrame = new Uint8Array(44_556);
  expect(checkPdfRendererFacts(oversizedFrame, trusted)).toEqual(failure);

  const rows = trusted.projection.documents;
  const documents = rows.map((document) => ({
    ...document,
    byteLength: 8_388_608,
  }));
  const projection = { ...trusted.projection, documents };
  const oversizedSources = { ...trusted, projection };
  const oversizedSourceFrame = writeFrame(oversizedSources);
  expect(checkPdfRendererFacts(oversizedSourceFrame, oversizedSources)).toEqual(
    failure,
  );
  for (const badRows of [
    [...rows, rows[0]],
    [{ ...rows[0], pageCount: 26 }, ...rows.slice(1)],
    [{ ...rows[0], pageCount: 129 }, ...rows.slice(1)],
    [{ ...rows[0], byteLength: Number.MAX_SAFE_INTEGER }, ...rows.slice(1)],
    [rows[0], rows[0], ...rows.slice(2)],
  ]) {
    expect(
      checkPdfRendererFacts(frame, {
        ...trusted,
        projection: { ...projection, documents: badRows },
      }),
    ).toEqual(failure);
  }
});

it("charges the document and residual set pixel budgets", () => {
  const box: Box = [0, 0, 2000, 2000];
  const wide = "/MediaBox [0 0 2000 2000]";
  const observation = { media: box, width: 4000, height: 4000 };
  const document = Array<string>(8).fill(wide);
  const trusted = trustedInputs([document, document]);
  const pages = Array<Page>(8).fill(observation);
  const frame = writeFrame(trusted, [pages, pages]);
  expect(requireFacts(frame, trusted).totalRgbBytes).toBe(768_000_000);

  const excessive = trustedInputs([document, document, [wide]]);
  const excessiveFrame = writeFrame(excessive, [pages, pages, [observation]]);
  expect(checkPdfRendererFacts(excessiveFrame, excessive)).toEqual(failure);

  // Exercise the decoder's own document budget even if its caller skipped
  // T48's cumulative check while building otherwise matching page geometry.
  const overflow = trustedInputs([Array<string>(8).fill(wide)]);
  const previous = overflow.documents[0].pages;
  const extraPage = { ...previous[7], objectNumber: 11 };
  overflow.documents[0].pages = [...previous, extraPage];
  overflow.projection.documents[0].pageCount = 9;
  const overflowFrame = writeFrame(overflow, [[...pages, observation]]);
  expect(checkPdfRendererFacts(overflowFrame, overflow)).toEqual(failure);
});

it("returns deeply frozen facts detached from renderer and expectation inputs", () => {
  const trusted = trustedInputs();
  const frame = writeFrame(trusted);
  const facts = requireFacts(frame, trusted);
  const document = facts.documents[0];
  const page = document.pages[0];
  const parts = [
    facts,
    facts.documents,
    document,
    document.pages,
    page,
    page.mediaBits,
    page.cropBits,
    page.windowBits,
    page.clipBits,
    page.matrixBits,
    page.slice,
  ];
  expect(parts.every(Object.isFrozen)).toBe(true);

  frame.fill(0);
  trusted.documents[0].sourceSha256 = "00".repeat(32);
  const expectedDocument = trusted.projection.documents[0];
  expectedDocument.documentId = "changed";
  expect(document.sourceSha256).not.toBe(trusted.documents[0].sourceSha256);
  expect(document.documentId).not.toBe(expectedDocument.documentId);
  expect(page.mediaBits[2]).toBe(0x4024000000000000n);
  expect(page.slice.width).toBe(20);
  const shared = new Uint8Array(new SharedArrayBuffer(frame.length));
  shared.set(writeFrame(trustedInputs()));
  expect(checkPdfRendererFacts(shared, trustedInputs())).toEqual(failure);
});
