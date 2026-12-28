// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { deflateSync, inflateSync } from "node:zlib";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { inspectorControlSet } from "./inspector-handoff-fixtures.ts";
import { readPdfLayout } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import type { OpenPdfRaster } from "./normalized-background.ts";
import {
  freezeNormalizedPdfSet,
  readNormalizedPdfSetForReview,
} from "./normalized-freeze.ts";
import { reopenNormalizedPdf } from "./normalized-reopen.ts";
import { readPdfDocumentGeometry } from "./page-geometry.ts";
import { admitPdfSourceSet } from "./source-admission.ts";
import { PDF_STREAM_CHUNK_BYTES } from "./streams.ts";
import { PdfValueReader } from "./values.ts";

const require = createRequire(import.meta.url);
const writer: typeof CantooPdfLib = require("@cantoo/pdf-lib");

async function admittedInput(
  mode: "standard" | "sealed" = "standard",
  signal?: AbortSignal,
) {
  const fixtures = inspectorControlSet({ mode });
  const { projection, review, sources } = fixtures;
  const sourceSet = await admitPdfSourceSet(
    projection,
    review,
    sources,
    signal,
  );
  assert(sourceSet.success);
  return { ...fixtures, sourceSet, review, signal };
}

type NextPage = Awaited<ReturnType<OpenPdfRaster>>;
type Raster = NonNullable<Awaited<ReturnType<NextPage>>>;

function makeAdapter(
  change: (page: Raster, documentIndex: number) => Raster = (page) => page,
  pixels = (seed: number, length: number) => new Uint8Array(length).fill(seed),
) {
  let documentIndex = 0;
  const transferred: Uint8Array[] = [];
  const complete: number[] = [];
  const open = vi.fn<OpenPdfRaster>(async (source) => {
    const slot = documentIndex++;
    assert.equal(complete.length, slot);
    const reader = new PdfValueReader(await source.copyBytes());
    const { pages } = readPdfDocumentGeometry(
      reader,
      readPdfLayout(reader),
      128,
      128_000_000,
    );
    let index = 0;
    return async () => {
      const previous = transferred.at(-1);
      assert(!previous || previous.byteLength === 0);
      const pageIndex = index++;
      const page = pages[pageIndex];
      if (!page) {
        complete.push(slot);
        return undefined;
      }
      const observed = {
        ...page,
        documentId: source.documentId,
        documentVersionId: source.documentVersionId,
        pageNumber: pageIndex + 1,
        format: "rgb8" as const,
        byteLength: page.pixels * 3,
      };
      return change(
        {
          observed,
          async rasterize(length) {
            const rgb = pixels(15 + slot + pageIndex, length);
            transferred.push(rgb);
            return { observed, rgb };
          },
        },
        slot,
      );
    };
  });
  return { open, complete };
}

function alterSerialization(
  alter: (
    bytes: Uint8Array<ArrayBuffer>,
    index: number,
  ) => Uint8Array<ArrayBuffer>,
  padLastSlot = false,
) {
  let index = 0;
  class AlteredWriter extends writer.PDFWriter {
    protected override async computeBufferSize(incremental: boolean) {
      const serialization = await super.computeBufferSize(incremental);
      if (padLastSlot && index === 1) {
        serialization.size += 1;
      }
      return serialization;
    }

    override async serializeToBuffer() {
      return alter(await super.serializeToBuffer(), index++);
    }
  }
  return { ...writer, PDFWriter: AlteredWriter };
}

function claimSize(size: number) {
  const writeHeader = vi.fn();
  class SizedWriter extends writer.PDFWriter {
    protected override async computeBufferSize(incremental: boolean) {
      const serialization = await super.computeBufferSize(incremental);
      vi.spyOn(serialization.header, "copyBytesInto").mockImplementation(
        writeHeader,
      );
      return { ...serialization, size };
    }
  }
  return { boundedWriter: { ...writer, PDFWriter: SizedWriter }, writeHeader };
}

function noise(seed: number, length: number) {
  const words = new Uint32Array(Math.ceil(length / 4));
  let state = seed;
  for (let index = 0; index < words.length; index += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    words[index] = state;
  }
  return new Uint8Array(words.buffer, 0, length).slice();
}

async function largeSources(firstPage: [number, number] = [1_350, 1_150]) {
  const { projection, review } = inspectorControlSet();
  const sources = [];
  for (const [index, slot] of projection.documents.entries()) {
    const pdf = await writer.PDFDocument.create({ updateMetadata: false });
    pdf.addPage(index === 0 ? firstPage : [1_300, 1_000]);
    if (index === 0) {
      pdf.addPage([20, 20]);
    }
    const bytes = await pdf.save({
      useObjectStreams: false,
      addDefaultPage: false,
      updateFieldAppearances: false,
    });
    slot.byteLength = bytes.byteLength;
    sources.push({
      documentId: slot.documentId,
      documentVersionId: slot.documentVersionId,
      snapshot: new Blob([Uint8Array.from(bytes)]),
    });
  }
  const sourceSet = await admitPdfSourceSet(projection, review, sources);
  assert(sourceSet.success);
  return { review, sourceSet };
}

describe("freeze the normalized PDF set", () => {
  it.each(["standard", "sealed"] as const)(
    "freezes two ordered documents in %s mode",
    async (mode) => {
      const input = await admittedInput(mode);
      const { open, complete } = makeAdapter();
      const result = await freezeNormalizedPdfSet(writer, input, open);
      expect(result).toMatchObject({
        mode,
        stage: "normalized",
        totalPages: 3,
      });
      expect(open.mock.calls.map(([source]) => source)).toEqual(
        input.sourceSet.documents,
      );
      expect(complete).toEqual([0, 1]);
      expect(
        result.documents.map(
          ({ documentId, documentVersionId, pageCount }) => ({
            documentId,
            documentVersionId,
            pageCount,
          }),
        ),
      ).toEqual(
        input.projection.documents.map(
          ({ documentId, documentVersionId, pageCount }) => ({
            documentId,
            documentVersionId,
            pageCount,
          }),
        ),
      );
      expect(result.documents[0].pages[0]).toMatchObject({
        widthMillionths: 249_999_999,
        heightMillionths: 300_500_001,
        widthPoints: 249.999999,
        heightPoints: 300.500001,
        pixelWidth: 500,
        pixelHeight: 602,
      });
      expect(result.totalBytes).toBe(
        result.documents.reduce((sum, { pdf }) => sum + pdf.size, 0),
      );
      expect(Object.isFrozen(result.documents)).toBe(true);
      const repeated = await freezeNormalizedPdfSet(
        writer,
        input,
        makeAdapter().open,
      );
      for (const [index, document] of result.documents.entries()) {
        expect(document.byteLength).toBe(document.pdf.size);
        expect(Object.isFrozen(document)).toBe(true);
        expect(Object.isFrozen(document.pages[0])).toBe(true);
        const bytes = new Uint8Array(await document.pdf.arrayBuffer());
        expect(bytes).toEqual(
          new Uint8Array(await repeated.documents[index].pdf.arrayBuffer()),
        );
        const reader = new PdfValueReader(bytes);
        const layout = readPdfLayout(reader);
        const firstImage = [...layout.objects.values()].find(
          ({ value }) =>
            value.kind === "dictionary" &&
            value.entries.has("BitsPerComponent"),
        );
        assert(firstImage?.stream);
        const { start, end } = firstImage.stream;
        const page = document.pages[0];
        const length = page.pixelWidth * page.pixelHeight * 3;
        const rgb = inflateSync(bytes.subarray(start, end), {
          maxOutputLength: length,
        });
        expect(rgb.length).toBe(length);
        expect(rgb.every((byte) => byte === 15 + index)).toBe(true);

        bytes.fill(0);
        expect(new Uint8Array(await document.pdf.arrayBuffer())[0]).toBe(0x25);
      }
    },
  );

  it("rejects copied admission and replaced or edited reviews", async () => {
    const input = await admittedInput("sealed");
    const { open } = makeAdapter();
    await expect(
      freezeNormalizedPdfSet(
        writer,
        { ...input, sourceSet: { ...input.sourceSet } },
        open,
      ),
    ).rejects.toHaveProperty("code", "invalid_document");
    await expect(
      freezeNormalizedPdfSet(
        writer,
        { ...input, review: structuredClone(input.review) },
        open,
      ),
    ).rejects.toHaveProperty("code", "invalid_document");
    input.review.plan.fields[0].rect.x = 1;
    await expect(
      freezeNormalizedPdfSet(writer, input, open),
    ).rejects.toHaveProperty("code", "invalid_document");
    expect(open).not.toHaveBeenCalled();
  });

  it("rejects a crossed slot after the first completes", async () => {
    const input = await admittedInput();
    const { open, complete } = makeAdapter((page, index) => {
      if (index === 0) {
        return page;
      }
      return {
        ...page,
        observed: {
          ...page.observed,
          documentId: input.sourceSet.documents[0].documentId,
        },
      };
    });
    await expect(freezeNormalizedPdfSet(writer, input, open)).rejects.toEqual(
      expect.objectContaining({ code: "invalid_document" }),
    );
    expect(complete).toEqual([0]);
  });

  it.each(["trailing", "rgb", "profile", "geometry"] as const)(
    "rejects %s changes in writer output",
    async (kind) => {
      const input = await admittedInput();
      const first = makeAdapter();
      const alter = (bytes: Uint8Array<ArrayBuffer>, index: number) => {
        if (index === 0) {
          return bytes;
        }
        if (kind === "trailing") {
          // Leave the original EOF intact and exercise the layout recheck.
          bytes[bytes.length - 1] = 0x78;
          return bytes;
        }
        const layout = readPdfLayout(new PdfValueReader(bytes));
        if (kind === "rgb") {
          const image = [...layout.objects.values()].find(
            ({ value }) =>
              value.kind === "dictionary" &&
              value.entries.has("BitsPerComponent"),
          );
          assert(image?.stream);
          bytes[image.stream.start] ^= 1;
        } else {
          const key = kind === "profile" ? "/CropBox" : "0 0 20 20";
          const offset = Buffer.from(bytes).indexOf(key);
          assert(offset >= 0);
          bytes.set(Buffer.from(kind === "profile" ? "/MarkBox" : "1"), offset);
        }
        return bytes;
      };
      const injected = alterSerialization(alter, kind === "trailing");
      await expect(
        freezeNormalizedPdfSet(injected, input, first.open),
      ).rejects.toHaveProperty("code", "verification_failed");
      expect(first.complete).toEqual([0, 1]);
    },
  );

  it.each(["standard", "sealed"] as const)(
    "checks the %s writer size before allocating output",
    async (mode) => {
      const input = await admittedInput(mode);
      const limit =
        mode === "sealed"
          ? pdfProcessingLimits.sealedBytesPerArtifact
          : pdfProcessingLimits.standardBytesPerArtifact;
      const { boundedWriter, writeHeader } = claimSize(limit + 1);
      await expect(
        freezeNormalizedPdfSet(boundedWriter, input, makeAdapter().open),
      ).rejects.toHaveProperty("code", "processing_limit");
      expect(writeHeader).not.toHaveBeenCalled();
    },
  );

  it("charges actual lengths against the final slot's remaining byte budget", async () => {
    const input = await largeSources();
    const { open, complete } = makeAdapter(undefined, noise);
    await expect(
      freezeNormalizedPdfSet(writer, input, open),
    ).rejects.toHaveProperty("code", "processing_limit");
    expect(open).toHaveBeenCalledTimes(2);
    expect(complete).toEqual([0]);
  }, 20_000);

  it("rejects a writer context reused for another slot", async () => {
    const input = await admittedInput();
    const document = await writer.PDFDocument.create({ updateMetadata: false });
    const create = vi
      .spyOn(writer.PDFDocument, "create")
      .mockResolvedValue(document);
    try {
      await expect(
        freezeNormalizedPdfSet(writer, input, makeAdapter().open),
      ).rejects.toHaveProperty("code", "invalid_document");
      expect(create).toHaveBeenCalledTimes(2);
    } finally {
      create.mockRestore();
    }
  });

  it("rechecks actual serialized length", async () => {
    const input = await admittedInput();
    const injected = alterSerialization((bytes) => bytes.subarray(1));
    await expect(
      freezeNormalizedPdfSet(injected, input, makeAdapter().open),
    ).rejects.toHaveProperty("code", "verification_failed");
  });

  it("discards a late adapter error or review mutation", async () => {
    const input = await admittedInput();
    const late = makeAdapter((page, index) => {
      if (index === 1) {
        throw new Error("synthetic adapter failure");
      }
      return page;
    });
    await expect(
      freezeNormalizedPdfSet(writer, input, late.open),
    ).rejects.toHaveProperty("code", "processing_unavailable");
    expect(late.complete).toEqual([0]);

    const edited = makeAdapter((page, index) => {
      if (index === 1) {
        input.review.grants[0].access = "preview-only";
      }
      return page;
    });
    await expect(
      freezeNormalizedPdfSet(writer, input, edited.open),
    ).rejects.toHaveProperty("code", "invalid_document");
    expect(edited.complete).toEqual([0, 1]);
  });

  it("discards completed slots when the last save aborts", async () => {
    const abort = new AbortController();
    const input = await admittedInput("sealed", abort.signal);
    const { open, complete } = makeAdapter();
    const injected = alterSerialization((bytes, index) => {
      if (index === 1) {
        abort.abort();
      }
      return bytes;
    });
    await expect(
      freezeNormalizedPdfSet(injected, input, open),
    ).rejects.toHaveProperty("code", "processing_unavailable");
    expect(complete).toEqual([0, 1]);
    await expect(
      freezeNormalizedPdfSet(writer, input, open),
    ).rejects.toHaveProperty("code", "processing_unavailable");
    expect(open).toHaveBeenCalledTimes(2);
  });
});

function editNormalizedObjects(
  bytes: Uint8Array<ArrayBuffer>,
  edit: (objects: string[]) => void,
) {
  const layout = readPdfLayout(new PdfValueReader(bytes));
  const original = Buffer.from(bytes);
  const objects = [...layout.objects.values()].map(({ start, end }) =>
    original.subarray(start, end).toString("latin1"),
  );
  const first = layout.objects.get(1);
  assert(first);
  let body = original.subarray(0, first.start).toString("latin1");
  edit(objects);

  // Repair the xref so structural denials test objects rather than offsets.
  const offsets = ["0000000000 65535 f "];
  for (const object of objects) {
    offsets.push(String(body.length).padStart(10, "0") + " 00000 n ");
    body += object + "\n\n";
  }
  return Buffer.from(
    body +
      [
        "xref",
        "0 " + offsets.length,
        ...offsets,
        "trailer",
        "<< /Size " + offsets.length + " /Root 2 0 R >>",
        "startxref",
        String(body.length),
        "%%EOF",
      ].join("\n"),
    "latin1",
  );
}

function editImage(object: string, edit: (image: Buffer) => Buffer) {
  const start = object.indexOf("\nstream\n") + "\nstream\n".length;
  const end = object.lastIndexOf("\nendstream");
  assert(start >= "\nstream\n".length && end > start);
  const payload = edit(Buffer.from(object.slice(start, end), "latin1"));
  return (
    object
      .slice(0, start)
      .replace(/\/Length \d+/, "/Length " + payload.length) +
    payload.toString("latin1") +
    object.slice(end)
  );
}

describe("reopen a persisted normalized PDF", () => {
  const standard = { mode: "standard" } as const;

  async function fixture(mode: "standard" | "sealed" = "standard") {
    const input = await admittedInput(mode);
    const set = await freezeNormalizedPdfSet(writer, input, makeAdapter().open);
    const document = set.documents[0];
    const bytes = new Uint8Array(await document.pdf.arrayBuffer());
    return { bytes, document, input };
  }

  it.each(["standard", "sealed"] as const)(
    "retains the exact %s bytes and independent upright page facts",
    async (mode) => {
      const { bytes, document, input } = await fixture(mode);
      const expected = bytes.slice();
      const offsetView = new Uint8Array(bytes.length + 4);
      offsetView.set(bytes, 2);
      const pending = reopenNormalizedPdf(offsetView.subarray(2, -2), { mode });
      offsetView.fill(0);

      const reopened = await pending;
      expect(reopened.pages).toMatchObject(document.pages);
      expect(reopened.pageCount).toBe(2);
      expect(reopened.byteLength).toBe(expected.length);
      expect(Object.isFrozen(reopened)).toBe(true);
      expect(Object.isFrozen(reopened.pages)).toBe(true);
      expect(
        readNormalizedPdfSetForReview(reopened, input.review),
      ).toBeUndefined();
      expect(new Uint8Array(await reopened.pdf.arrayBuffer())).toEqual(
        expected,
      );
      const [first] = reopened.pages;
      expect(Object.isFrozen(first)).toBe(true);
      expect(Object.isFrozen(first.image)).toBe(true);
      const drawing = await first.drawing.bytes.text();
      expect(drawing).toBe(
        "q\n0 0 249.999999 300.500001 re W n\n250 0 0 301 0 -0.499999 cm\n/Bg Do\nQ\n",
      );

      const { objects } = readPdfLayout(new PdfValueReader(expected));
      for (const [index, page] of reopened.pages.entries()) {
        const stream = objects.get(page.image.objectNumber)?.stream;
        assert(stream);
        const encoded = new Uint8Array(await page.image.bytes.arrayBuffer());
        expect(encoded).toEqual(expected.subarray(stream.start, stream.end));
        const pixels = inflateSync(encoded, {
          maxOutputLength: page.rgbByteLength,
        });
        expect(pixels.length).toBe(page.pixelWidth * page.pixelHeight * 3);
        expect(pixels.every((value) => value === 15 + index)).toBe(true);
        encoded.fill(0);
        expect(await page.image.bytes.arrayBuffer()).toEqual(
          expected.slice(stream.start, stream.end).buffer,
        );
      }
    },
  );

  it.each([
    ["offset box", 2, /\/CropBox \[\s*0\b/, "/CropBox [ 1"],
    ["rotation", 2, "/Type /Page", "/Rotate 90\n/Type /Page"],
    ["raster dimensions", 3, "/Width 500", "/Width 501"],
    ["clip operator", 4, "re W n", "re W f"],
    ["fractional placement", 4, "-0.499999 cm", "-0.499998 cm"],
    ["shared background", 5, "/Bg 7 0 R", "/Bg 4 0 R"],
    ["shared drawing", 5, "/Contents 8 0 R", "/Contents 5 0 R"],
    ["reordered kids", 0, /\[\s*3 0 R\s+6 0 R\s*\]/, "[ 6 0 R 3 0 R ]"],
    ["incorrect length", 3, /\/Length \d+/, "/Length 2"],
    ["indirect length", 3, /\/Length \d+/, "/Length 2 0 R"],
    ["extra filter parameter", 3, "/Filter", "/DecodeParms null\n/Filter"],
  ] as const)("rejects %s", async (_, index, from, to) => {
    const { bytes } = await fixture();
    const changed = editNormalizedObjects(bytes, (objects) => {
      assert.notEqual(objects[index], objects[index].replace(from, to));
      objects[index] = objects[index].replace(from, to);
    });
    await expect(reopenNormalizedPdf(changed, standard)).rejects.toMatchObject({
      code: "verification_failed",
      message: "verification_failed",
    });
  });

  it("rejects extra objects and a second revision", async () => {
    const { bytes } = await fixture();
    const extra = editNormalizedObjects(bytes, (objects) => {
      objects.push("9 0 obj\n[]\nendobj");
    });
    const duplicate = Buffer.concat([Buffer.from(bytes), Buffer.from(bytes)]);
    for (const changed of [extra, duplicate]) {
      await expect(
        reopenNormalizedPdf(changed, standard),
      ).rejects.toHaveProperty("code", "verification_failed");
    }
  });

  it.each([
    ["truncation", (image: Buffer) => image.subarray(0, -1)],
    [
      "trailing data",
      (image: Buffer) => Buffer.concat([image, Buffer.from([0])]),
    ],
    [
      "checksum mismatch",
      (image: Buffer) => {
        image[image.length - 1] ^= 1;
        return image;
      },
    ],
    ["extra member", (image: Buffer) => Buffer.concat([image, image])],
    ["too few samples", () => deflateSync(Buffer.alloc(3))],
    [
      "too many samples",
      (image: Buffer) =>
        deflateSync(Buffer.concat([inflateSync(image), Buffer.from([0])])),
    ],
  ] as const)("rejects %s after an earlier page passes", async (_, edit) => {
    const { bytes } = await fixture();
    const changed = editNormalizedObjects(bytes, (objects) => {
      objects[6] = editImage(objects[6], edit);
    });
    await expect(reopenNormalizedPdf(changed, standard)).rejects.toHaveProperty(
      "code",
      "verification_failed",
    );
  });

  it("checks structure without establishing reviewed artifact identity", async () => {
    const { bytes, document } = await fixture();
    const changed = editNormalizedObjects(bytes, (objects) => {
      objects[3] = editImage(objects[3], (image) =>
        deflateSync(inflateSync(image).fill(23)),
      );
    });
    const reopened = await reopenNormalizedPdf(changed, standard);
    expect(reopened.pages).toMatchObject(document.pages);
    expect(new Uint8Array(await reopened.pdf.arrayBuffer())).not.toEqual(bytes);
  });

  it("preflights artifact and cumulative geometry limits before decoding", async () => {
    const { bytes } = await fixture();
    const measured = await reopenNormalizedPdf(bytes, standard);
    const decoder = vi.fn();
    vi.stubGlobal("DecompressionStream", decoder);
    try {
      for (const options of [
        { remainingSetBytes: bytes.length - 1 },
        { remainingSetPages: 1 },
        { remainingSetPixels: measured.pixels - 1 },
        { remainingSetPixels: Number.NaN },
      ]) {
        await expect(
          reopenNormalizedPdf(bytes, { ...standard, ...options }),
        ).rejects.toHaveProperty("code", "processing_limit");
      }
      const oversized = new Uint8Array(
        pdfProcessingLimits.sealedBytesPerArtifact + 1,
      );
      await expect(
        reopenNormalizedPdf(oversized, { mode: "sealed" }),
      ).rejects.toHaveProperty("code", "processing_limit");
      expect(decoder).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("validates a 48,000,000-byte RGB page from the real writer", async () => {
    const input = await largeSources([2_000, 2_000]);
    const set = await freezeNormalizedPdfSet(writer, input, makeAdapter().open);
    const pdf = set.documents[0].pdf;
    const reopened = await reopenNormalizedPdf(
      new Uint8Array(await pdf.arrayBuffer()),
      standard,
    );
    expect(reopened.pages[0]).toMatchObject({
      pixelWidth: 4_000,
      pixelHeight: 4_000,
      rgbByteLength: 48_000_000,
    });
  }, 20_000);

  it("discards all output on cancellation while reading the second page", async () => {
    const { bytes } = await fixture();
    const layout = readPdfLayout(new PdfValueReader(bytes));
    const second = layout.objects.get(7)?.stream;
    assert(second);
    const abort = new AbortController();
    const copy = PdfValueReader.prototype.copyBytes;
    const copied = vi.spyOn(PdfValueReader.prototype, "copyBytes");
    copied.mockImplementation(function (this: PdfValueReader, from, to) {
      if (from === second.start) {
        abort.abort(new Error("synthetic abort reason"));
      }
      return copy.call(this, from, to);
    });
    try {
      const run = () =>
        reopenNormalizedPdf(bytes, {
          ...standard,
          signal: abort.signal,
        });
      const failure = {
        code: "processing_unavailable",
        message: "processing_unavailable",
      };
      await expect(run()).rejects.toMatchObject(failure);
      expect(copied).toHaveBeenCalledWith(
        second.start,
        Math.min(second.end, second.start + PDF_STREAM_CHUNK_BYTES),
      );
      copied.mockClear();
      await expect(run()).rejects.toMatchObject(failure);
      expect(copied).not.toHaveBeenCalled();
    } finally {
      copied.mockRestore();
    }
  });
});
