// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { inflateSync } from "node:zlib";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { readPdfLayout, type PdfLayout } from "./layout.ts";
import { PdfValueReader, type PdfValue } from "./values.ts";

// The published ESM entry imports JSON without the Node-required attribute.
const require = createRequire(import.meta.url);
const { PDFDocument }: typeof CantooPdfLib = require("@cantoo/pdf-lib");

// Synthetic opaque RGB PNG containing two pixels in one row.
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEklEQVR4AQEHAPj/AOZBGQxQvgiWAlvRRt79AAAAAElFTkSuQmCC";
const pixels = [230, 65, 25, 12, 80, 190];
const fixedDate = "2000-01-01T00:00:00Z";
const rawOperators = "q\nQ\n";
const decoder = new TextDecoder();

async function saveSyntheticPages() {
  const document = await PDFDocument.create({ updateMetadata: false });
  document.setCreationDate(new Date(fixedDate));
  document.setModificationDate(new Date(fixedDate));

  const last = document.addPage([96, 72]);
  const first = document.insertPage(0, [72, 96]);
  const image = await document.embedPng(png);
  const rawStream = document.context.register(
    document.context.stream(rawOperators),
  );
  first.node.addContentStream(rawStream);
  first.drawImage(image, { x: 2, y: 4, width: 20, height: 10 });
  last.drawImage(image, { x: 6, y: 8, width: 20, height: 10 });

  const bytes = await document.save({
    useObjectStreams: false,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
  return {
    bytes,
    pageNumbers: [first.ref.objectNumber, last.ref.objectNumber],
    imageNumber: image.ref.objectNumber,
    rawStreamNumber: rawStream.objectNumber,
  };
}

function entry(dictionary: PdfValue, key: string) {
  assert(dictionary.kind === "dictionary");
  return dictionary.entries.get(key)?.value;
}

function objectFor(layout: PdfLayout, reference: PdfValue | undefined) {
  assert(reference?.kind === "reference");
  const object = layout.objects.get(reference.objectNumber);
  assert(object);
  return object;
}

function payload(
  reader: PdfValueReader,
  layout: PdfLayout,
  reference: PdfValue,
) {
  const { stream, value } = objectFor(layout, reference);
  assert(stream);
  const { start, end } = stream;
  expect(entry(value, "Length")).toMatchObject({
    kind: "integer",
    value: end - start,
  });
  expect(decoder.decode(reader.copyBytes(start - 8, start))).toBe("\nstream\n");
  expect(decoder.decode(reader.copyBytes(end, end + 10))).toBe("\nendstream");
  return reader.copyBytes(start, end);
}

function inflate(bytes: Uint8Array) {
  return inflateSync(bytes, { maxOutputLength: 1_024 });
}

describe("pinned writer qualification", () => {
  it("preserves page order and classic stream spans", async () => {
    const { bytes, pageNumbers, imageNumber, rawStreamNumber } =
      await saveSyntheticPages();
    const reader = new PdfValueReader(bytes);
    const layout = readPdfLayout(reader);
    expect(layout.version).toBe("1.7");
    expect(layout.byteLength).toBe(bytes.length);
    const xref = reader.copyBytes(layout.xrefStart, layout.xrefStart + 5);
    expect(decoder.decode(xref)).toBe("xref\n");

    const catalog = objectFor(layout, layout.root).value;
    expect(entry(catalog, "Metadata")).toBeUndefined();
    const info = objectFor(layout, entry(layout.trailer, "Info")).value;
    assert(info.kind === "dictionary");
    const metadataKeys = [...info.entries.keys()].sort();
    expect(metadataKeys).toEqual(["CreationDate", "ModDate"]);
    for (const { value } of info.entries.values()) {
      expect(value.kind).toBe("literal_string");
      expect(decoder.decode(reader.copyBytes(value.start, value.end))).toBe(
        "(D:20000101000000Z)",
      );
    }
    expect(entry(layout.trailer, "ID")).toBeUndefined();

    const pageTree = objectFor(layout, entry(catalog, "Pages"));
    expect(entry(pageTree.value, "Type")).toMatchObject({
      kind: "name",
      name: "Pages",
    });
    expect(entry(pageTree.value, "Count")).toMatchObject({
      kind: "integer",
      value: 2,
    });
    const kids = entry(pageTree.value, "Kids");
    assert(kids?.kind === "array");
    const pages = kids.items.map((kid) => objectFor(layout, kid));
    expect(pages.map(({ objectNumber }) => objectNumber)).toEqual(pageNumbers);
    expect(pageNumbers[0]).toBeGreaterThan(pageNumbers[1]);

    for (const [index, page] of pages.entries()) {
      expect(page.stream).toBeUndefined();
      expect(entry(page.value, "Type")).toMatchObject({
        kind: "name",
        name: "Page",
      });
      expect(objectFor(layout, entry(page.value, "Parent"))).toBe(pageTree);
      const box = entry(page.value, "MediaBox");
      assert(box?.kind === "array");
      const size = index === 0 ? [72, 96] : [96, 72];
      expect(box.items).toMatchObject(
        [0, 0, ...size].map((value) => ({ kind: "integer", value })),
      );

      const resources = entry(page.value, "Resources");
      assert(resources);
      const images = entry(resources, "XObject");
      assert(images?.kind === "dictionary");
      expect(images.entries.size).toBe(1);
      const [[imageName, { value: imageRef }]] = images.entries;
      const image = objectFor(layout, imageRef);
      expect(image.objectNumber).toBe(imageNumber);
      for (const [key, name] of [
        ["Type", "XObject"],
        ["Subtype", "Image"],
        ["ColorSpace", "DeviceRGB"],
        ["Filter", "FlateDecode"],
      ]) {
        expect(entry(image.value, key)).toMatchObject({ kind: "name", name });
      }
      for (const [key, value] of [
        ["Width", 2],
        ["Height", 1],
        ["BitsPerComponent", 8],
      ] as const) {
        expect(entry(image.value, key)).toMatchObject({
          kind: "integer",
          value,
        });
      }
      expect(entry(image.value, "SMask")).toBeUndefined();
      expect([...inflate(payload(reader, layout, imageRef))]).toEqual(pixels);

      const contents = entry(page.value, "Contents");
      assert(contents?.kind === "array");
      expect(contents.items).toHaveLength(index === 0 ? 2 : 1);
      if (index === 0) {
        const rawRef = contents.items[0];
        const raw = objectFor(layout, rawRef);
        expect(raw.objectNumber).toBe(rawStreamNumber);
        expect(entry(raw.value, "Filter")).toBeUndefined();
        expect(decoder.decode(payload(reader, layout, rawRef))).toBe(
          rawOperators,
        );
      }
      const drawingRef = contents.items[contents.items.length - 1];
      const drawing = objectFor(layout, drawingRef);
      expect(entry(drawing.value, "Filter")).toMatchObject({
        kind: "name",
        name: "FlateDecode",
      });
      const operators = decoder.decode(
        inflate(payload(reader, layout, drawingRef)),
      );
      const position = index === 0 ? "2 4" : "6 8";
      expect(operators).toContain(`1 0 0 1 ${position} cm\n`);
      expect(operators).toContain("20 0 0 10 0 0 cm\n");
      const draws = operators.match(/\/[^\s/]+ Do\n/g);
      expect(draws).toEqual([`/${imageName} Do\n`]);
    }
  });

  it("repeats the same bytes from fresh documents", async () => {
    const first = await saveSyntheticPages();
    const second = await saveSyntheticPages();
    expect(second.bytes).toEqual(first.bytes);
  });
});
