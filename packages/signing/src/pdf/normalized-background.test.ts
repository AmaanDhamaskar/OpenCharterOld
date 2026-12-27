// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { inflateSync } from "node:zlib";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { freezePdfBlankCandidate } from "./blank-candidate.ts";
import { inspectorControlSet } from "./inspector-handoff-fixtures.ts";
import { readPdfLayout, type PdfLayout } from "./layout.ts";
import {
  buildPdfBackground,
  type OpenPdfRaster,
  type PdfRasterPage,
} from "./normalized-background.ts";
import { readPdfDocumentGeometry } from "./page-geometry.ts";
import { readPdfPages } from "./page-tree.ts";
import { admitPdfSourceSet } from "./source-admission.ts";
import { PdfValueReader, type PdfValue } from "./values.ts";

const require = createRequire(import.meta.url);
const writer: typeof CantooPdfLib = require("@cantoo/pdf-lib");
const decoder = new TextDecoder();

async function admittedInput(
  mode: "sealed" | "standard" = "standard",
  signal?: AbortSignal,
) {
  const { projection, review, sources } = inspectorControlSet({ mode });
  const sourceSet = await admitPdfSourceSet(
    projection,
    review,
    sources,
    signal,
  );
  assert(sourceSet.success);
  return {
    sourceSet,
    review,
    signal,
    documentIndex: 0,
    remainingSetBytes: 32 * 1024 * 1024,
    remainingSetPages: sourceSet.totalPages,
    remainingSetPixels: sourceSet.totalPixels,
  };
}

function syntheticRgb(index: number, length: number) {
  const bytes = new Uint8Array(length).fill(15 + index);
  bytes.set([255, 26, 90], 0);
  bytes.set([18, 0, 200], length - 3);
  return bytes;
}

function adapter(
  adjust: (page: PdfRasterPage, index: number) => PdfRasterPage | undefined = (
    page,
  ) => page,
) {
  const handedOff: Uint8Array[] = [];
  const render = vi.fn(syntheticRgb);
  const open = vi.fn<OpenPdfRaster>(async (source) => {
    // Reopen the T61 slot independently to simulate the renderer observations.
    const reader = new PdfValueReader(await source.copyBytes());
    const { pages } = readPdfDocumentGeometry(
      reader,
      readPdfLayout(reader),
      128,
      128_000_000,
    );
    let index = 0;
    return async () => {
      const previous = handedOff.at(-1);
      if (previous) {
        assert.equal(previous.byteLength, 0);
      }
      const pageIndex = index++;
      const page = pages[pageIndex] ?? pages[0];
      const observed = {
        documentId: source.documentId,
        documentVersionId: source.documentVersionId,
        pageNumber: pageIndex + 1,
        format: "rgb8" as const,
        byteLength: page.pixels * 3,
        objectNumber: page.objectNumber,
        generation: page.generation,
        viewBox: page.viewBox,
        rotation: page.rotation,
        pixelWidth: page.pixelWidth,
        pixelHeight: page.pixelHeight,
      };
      const raster = {
        observed,
        async rasterize(length: number) {
          assert.equal(length, observed.byteLength);
          const rgb = render(pageIndex, length);
          handedOff.push(rgb);
          return { observed: { ...observed }, rgb };
        },
      };
      return pageIndex < pages.length ? adjust(raster, pageIndex) : undefined;
    };
  });
  return { open, render, handedOff };
}

function dictionary(value?: PdfValue) {
  assert(value?.kind === "dictionary");
  return value.entries;
}

function entry(value: PdfValue, key: string) {
  return dictionary(value).get(key)?.value;
}

function resolve(layout: PdfLayout, value?: PdfValue) {
  assert(value?.kind === "reference");
  const object = layout.objects.get(value.objectNumber);
  assert(object);
  return object;
}

function arrayNumbers(value?: PdfValue) {
  assert(value?.kind === "array");
  return value.items.map((item) => {
    assert(item.kind === "integer" || item.kind === "real");
    return item.value;
  });
}

function payload(reader: PdfValueReader, object: ReturnType<typeof resolve>) {
  const { stream } = object;
  assert(stream);
  expect(entry(object.value, "Length")).toMatchObject({
    kind: "integer",
    value: stream.end - stream.start,
  });
  return reader.copyBytes(stream.start, stream.end);
}

const expectedPages = [
  {
    box: [0, 0, 249.999999, 300.500001],
    pixels: [500, 602],
    clip: "0 0 249.999999 300.500001 re W n",
    matrix: "250 0 0 301 0 -0.499999 cm",
  },
  {
    box: [0, 0, 400.000001, 305],
    pixels: [801, 610],
    clip: "0 0 400.000001 305 re W n",
    matrix: "400.5 0 0 305 0 0 cm",
  },
];

function checkBackgroundPages(reader: PdfValueReader, layout: PdfLayout) {
  const pages = readPdfPages(layout);
  expect(pages).toHaveLength(expectedPages.length);
  for (const [index, page] of pages.entries()) {
    const { box, pixels, clip, matrix } = expectedPages[index];
    const object = layout.objects.get(page.objectNumber);
    assert(object);
    expect([...dictionary(object.value).keys()].sort()).toEqual([
      "Contents",
      "CropBox",
      "MediaBox",
      "Parent",
      "Resources",
      "Type",
    ]);
    expect(arrayNumbers(page.mediaBox)).toEqual(box);
    expect(arrayNumbers(page.cropBox)).toEqual(box);
    const resources = entry(object.value, "Resources");
    expect([...dictionary(resources).keys()]).toEqual(["XObject"]);
    assert(resources);
    const images = entry(resources, "XObject");
    expect([...dictionary(images).keys()]).toEqual(["Bg"]);
    assert(images);
    const image = resolve(layout, entry(images, "Bg"));
    expect([...dictionary(image.value).keys()].sort()).toEqual([
      "BitsPerComponent",
      "ColorSpace",
      "Filter",
      "Height",
      "Interpolate",
      "Length",
      "Subtype",
      "Type",
      "Width",
    ]);
    for (const [key, name] of [
      ["Type", "XObject"],
      ["Subtype", "Image"],
      ["ColorSpace", "DeviceRGB"],
      ["Filter", "FlateDecode"],
    ]) {
      expect(entry(image.value, key)).toMatchObject({ kind: "name", name });
    }
    expect(entry(image.value, "Width")).toMatchObject({ value: pixels[0] });
    expect(entry(image.value, "Height")).toMatchObject({ value: pixels[1] });
    expect(entry(image.value, "BitsPerComponent")).toMatchObject({ value: 8 });
    expect(entry(image.value, "Interpolate")).toMatchObject({ value: false });
    const rgbLength = pixels[0] * pixels[1] * 3;
    const rgb = inflateSync(payload(reader, image), {
      maxOutputLength: rgbLength,
    });
    expect(rgb.compare(syntheticRgb(index, rgbLength))).toBe(0);

    const operators = resolve(layout, entry(object.value, "Contents"));
    expect([...dictionary(operators.value).keys()]).toEqual(["Length"]);
    expect(decoder.decode(payload(reader, operators))).toBe(
      ["q", clip, matrix, "/Bg Do", "Q", ""].join("\n"),
    );
  }
}

async function serialize(document: CantooPdfLib.PDFDocument) {
  return document.save({
    useObjectStreams: false,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
}

describe("normalized PDF background", () => {
  it.each(["standard", "sealed"] as const)(
    "writes an exact, deterministic flat background for %s",
    async (mode) => {
      const input = await admittedInput(mode);
      expect(
        input.sourceSet.documents[0].geometry.pages.map(
          ({ objectNumber }) => objectNumber,
        ),
      ).toEqual([8, 3]);
      const { open, render, handedOff } = adapter();
      const result = await buildPdfBackground(writer, input, open);
      expect(result.pageCount).toBe(2);
      expect(render).toHaveBeenCalledTimes(2);
      expect(handedOff.map((rgb) => rgb.byteLength)).toEqual([0, 0]);

      const bytes = await serialize(result.document);
      const reader = new PdfValueReader(bytes);
      const layout = readPdfLayout(reader);
      expect(layout.objects.size).toBe(8);
      expect([...layout.trailer.entries.keys()].sort()).toEqual([
        "Root",
        "Size",
      ]);
      const catalog = resolve(layout, layout.root).value;
      expect([...dictionary(catalog).keys()].sort()).toEqual(["Pages", "Type"]);
      const tree = resolve(layout, entry(catalog, "Pages")).value;
      expect([...dictionary(tree).keys()].sort()).toEqual([
        "Count",
        "Kids",
        "Type",
      ]);
      checkBackgroundPages(reader, layout);

      const repeat = await buildPdfBackground(writer, input, adapter().open);
      expect(Buffer.compare(await serialize(repeat.document), bytes)).toBe(0);
    },
  );

  it("freezes a T54 candidate with the same background", async () => {
    const input = await admittedInput();
    const { document } = await buildPdfBackground(
      writer,
      input,
      adapter().open,
    );
    const source = input.sourceSet.documents[0];
    const candidate = await freezePdfBlankCandidate(writer, document, {
      mode: input.sourceSet.mode,
      documentId: source.documentId,
      documentVersionId: source.documentVersionId,
      reviewedPageCount: source.pageCount,
      remainingSetBytes: input.remainingSetBytes,
      remainingSetPages: input.remainingSetPages,
    });
    expect(candidate.pageCount).toBe(2);
    const reader = new PdfValueReader(
      new Uint8Array(await candidate.pdf.arrayBuffer()),
    );
    checkBackgroundPages(reader, readPdfLayout(reader));
  });

  it("checks admission, slot and work before opening", async () => {
    const input = await admittedInput();
    const { open } = adapter();
    for (const wrong of [
      { sourceSet: { ...input.sourceSet } },
      { documentIndex: 2 },
      { remainingSetPixels: NaN },
    ]) {
      await expect(
        buildPdfBackground(writer, { ...input, ...wrong }, open),
      ).rejects.toHaveProperty("code", "invalid_document");
    }
    const first = input.sourceSet.documents[0];
    for (const lower of [
      { remainingSetPages: first.pageCount - 1 },
      { remainingSetPixels: first.geometry.pixels - 1 },
      { remainingSetBytes: 0 },
    ]) {
      await expect(
        buildPdfBackground(writer, { ...input, ...lower }, open),
      ).rejects.toHaveProperty("code", "processing_limit");
    }
    expect(open).not.toHaveBeenCalled();
  });

  it("rejects wrong page facts before rasterizing", async () => {
    const input = await admittedInput();
    for (const wrong of [
      { documentId: input.sourceSet.documents[1].documentId },
      { documentVersionId: input.sourceSet.documents[1].documentVersionId },
      { pageNumber: 2 },
      { objectNumber: 3 },
      { generation: 1 },
      { viewBox: [0, 0, 400, 300] as const },
      { rotation: 270 },
      { pixelWidth: 499 },
      { byteLength: 1 },
    ]) {
      const { open, render } = adapter((page) => ({
        ...page,
        observed: { ...page.observed, ...wrong },
      }));
      await expect(
        buildPdfBackground(writer, input, open),
      ).rejects.toHaveProperty("code", "invalid_document");
      expect(render).not.toHaveBeenCalled();
    }
  });

  it("rejects missing or extra pages and a changed handoff", async () => {
    const input = await admittedInput();
    const missing = adapter((page, index) => (index === 0 ? page : undefined));
    await expect(
      buildPdfBackground(writer, input, missing.open),
    ).rejects.toHaveProperty("code", "invalid_document");
    expect(missing.render).toHaveBeenCalledTimes(1);

    const control = adapter();
    const extra: OpenPdfRaster = async (source) => {
      const next = await control.open(source);
      let first: PdfRasterPage | undefined;
      return async () => {
        const page = await next();
        first ??= page;
        return page ?? first;
      };
    };
    await expect(
      buildPdfBackground(writer, input, extra),
    ).rejects.toHaveProperty("code", "invalid_document");
    expect(control.render).toHaveBeenCalledTimes(2);

    const changed = adapter((page) => ({
      ...page,
      async rasterize(length) {
        const result = await page.rasterize(length);
        return {
          ...result,
          observed: { ...result.observed, pixelHeight: 1 },
        };
      },
    }));
    await expect(
      buildPdfBackground(writer, input, changed.open),
    ).rejects.toHaveProperty("code", "invalid_document");
  });

  it("rejects an observation changed during rasterization", async () => {
    const input = await admittedInput();
    const { open } = adapter((page) => {
      const observed = { ...page.observed };
      return {
        observed,
        async rasterize(length) {
          const handoff = await page.rasterize(length);
          observed.pageNumber = 0;
          return handoff;
        },
      };
    });
    await expect(
      buildPdfBackground(writer, input, open),
    ).rejects.toHaveProperty("code", "invalid_document");
  });

  it("rejects invalid pixel storage", async () => {
    const input = await admittedInput();
    const resizable = (length: number) =>
      Reflect.construct(ArrayBuffer, [
        length,
        { maxByteLength: length },
      ]) as ArrayBuffer;
    for (const make of [
      (length: number) => new Uint8Array(length - 1),
      (length: number) => new Uint8Array(new ArrayBuffer(length + 1), 1),
      (length: number) => new Uint8Array(new SharedArrayBuffer(length)),
      (length: number) => new Uint8Array(resizable(length)),
      (length: number) => {
        const detached = new Uint8Array(length);
        structuredClone(detached.buffer, { transfer: [detached.buffer] });
        return detached;
      },
    ]) {
      const { open } = adapter((page) => ({
        ...page,
        async rasterize(length) {
          return { observed: page.observed, rgb: make(length) };
        },
      }));
      await expect(
        buildPdfBackground(writer, input, open),
      ).rejects.toHaveProperty("code", "invalid_document");
    }
  });

  it("fails atomically on cumulative encoded overflow", async () => {
    const input = await admittedInput();
    const limit = await buildPdfBackground(writer, input, adapter().open);
    const { open, render } = adapter();
    await expect(
      buildPdfBackground(
        writer,
        { ...input, remainingSetBytes: limit.encodedBytes - 1 },
        open,
      ),
    ).rejects.toHaveProperty("code", "processing_limit");
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("stops before opening or at handoff on cancellation", async () => {
    const early = new AbortController();
    const first = await admittedInput("standard", early.signal);
    early.abort();
    const { open } = adapter();
    await expect(
      buildPdfBackground(writer, first, open),
    ).rejects.toHaveProperty("code", "processing_unavailable");
    expect(open).not.toHaveBeenCalled();

    const late = new AbortController();
    const input = await admittedInput("standard", late.signal);
    const cancelled = adapter((page) => ({
      ...page,
      async rasterize(length) {
        const result = await page.rasterize(length);
        late.abort();
        return result;
      },
    }));
    await expect(
      buildPdfBackground(writer, input, cancelled.open),
    ).rejects.toHaveProperty("code", "processing_unavailable");
    expect(cancelled.render).toHaveBeenCalledTimes(1);
  });
});
