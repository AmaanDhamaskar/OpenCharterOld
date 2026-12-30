// SPDX-License-Identifier: AGPL-3.0-or-later

import { readPdfLayout, type PdfLayout } from "./layout.ts";
import type { buildPdfBackground } from "./normalized-background.ts";
import {
  readPdfDocumentGeometry,
  type PdfPageGeometry,
} from "./page-geometry.ts";
import type { PdfValue, PdfValueReader } from "./values.ts";

type WrittenPages = Awaited<
  ReturnType<typeof buildPdfBackground>
>["writtenPages"];

type IndirectObject = NonNullable<ReturnType<PdfLayout["objects"]["get"]>>;

export class PdfNormalizedProfileError extends Error {
  constructor() {
    super("verification_failed");
    this.name = "PdfNormalizedProfileError";
  }
}

function invalid(): never {
  throw new PdfNormalizedProfileError();
}

function fields(value: PdfValue | undefined, keys: readonly string[]) {
  if (
    value?.kind !== "dictionary" ||
    value.entries.size !== keys.length ||
    keys.some((key) => !value.entries.has(key))
  ) {
    return invalid();
  }
  return (key: string) => value.entries.get(key)?.value;
}

function ref(value: PdfValue | undefined) {
  if (value?.kind !== "reference" || value.generation !== 0) {
    return invalid();
  }
  return value.objectNumber;
}

function objectAt(layout: PdfLayout, number: number, isStream = false) {
  const object = layout.objects.get(number);
  if (!object || Boolean(object.stream) !== isStream) {
    return invalid();
  }
  return object;
}

function isInteger(value: PdfValue | undefined, expected: number) {
  return value?.kind === "integer" && value.value === expected;
}

function isName(value: PdfValue | undefined, expected: string) {
  return value?.kind === "name" && value.name === expected;
}

type Stream = Readonly<{ objectNumber: number; start: number; end: number }>;

function streamOf(object: IndirectObject): Stream {
  if (!object.stream) {
    return invalid();
  }
  return { objectNumber: object.objectNumber, ...object.stream };
}

function requireStream(
  reader: PdfValueReader,
  { start, end }: Stream,
  expected: Uint8Array,
) {
  if (end - start !== expected.length) {
    invalid();
  }
  for (let index = 0; index < expected.length; index += 1) {
    if (reader.byteAt(start + index) !== expected[index]) {
      invalid();
    }
  }
}

const utf8 = new TextEncoder();

function readPage(
  reader: PdfValueReader,
  layout: PdfLayout,
  page: PdfPageGeometry,
  index: number,
) {
  const { media, crop } = page.boxesInMillionths;
  const pageNumber = 3 + 3 * index;
  if (
    page.objectNumber !== pageNumber ||
    page.rotation !== 0 ||
    media[0] !== 0 ||
    media[1] !== 0 ||
    media.some((coordinate, index) => coordinate !== crop[index])
  ) {
    invalid();
  }

  const pageObject = objectAt(layout, pageNumber);
  const pageFields = fields(pageObject.value, [
    "Type",
    "Parent",
    "MediaBox",
    "CropBox",
    "Contents",
    "Resources",
  ]);
  for (const key of ["MediaBox", "CropBox"]) {
    const value = pageFields(key);
    if (
      value?.kind !== "array" ||
      value.items.some(({ kind }) => kind !== "integer" && kind !== "real")
    ) {
      invalid();
    }
  }
  const resources = fields(pageFields("Resources"), ["XObject"]);
  const xObjects = fields(resources("XObject"), ["Bg"]);
  const imageNumber = ref(xObjects("Bg"));
  const drawingNumber = ref(pageFields("Contents"));
  if (imageNumber !== pageNumber + 1 || drawingNumber !== pageNumber + 2) {
    invalid();
  }

  const image = objectAt(layout, imageNumber, true);
  const imageFields = fields(image.value, [
    "Type",
    "Subtype",
    "ColorSpace",
    "BitsPerComponent",
    "Filter",
    "Interpolate",
    "Width",
    "Height",
    "Length",
  ]);
  const interpolate = imageFields("Interpolate");
  if (
    !isName(imageFields("Type"), "XObject") ||
    !isName(imageFields("Subtype"), "Image") ||
    !isName(imageFields("ColorSpace"), "DeviceRGB") ||
    !isName(imageFields("Filter"), "FlateDecode") ||
    !isInteger(imageFields("BitsPerComponent"), 8) ||
    !isInteger(imageFields("Width"), page.pixelWidth) ||
    !isInteger(imageFields("Height"), page.pixelHeight) ||
    interpolate?.kind !== "boolean" ||
    interpolate.value
  ) {
    invalid();
  }

  const drawing = objectAt(layout, drawingNumber, true);
  fields(drawing.value, ["Length"]);
  const drawingStream = streamOf(drawing);
  const { widthPoints, heightPoints, pixelWidth, pixelHeight } = page;
  // The rounded raster starts at the top left and extends past the clip
  // only at the bottom and right. Use exact geometry for the bottom edge.
  const bottom = (media[3] - pixelHeight * 500_000) / 1_000_000;
  const clip = `0 0 ${widthPoints} ${heightPoints} re W n`;
  const matrix = `${pixelWidth / 2} 0 0 ${pixelHeight / 2} 0 ${bottom} cm`;
  requireStream(
    reader,
    drawingStream,
    utf8.encode(`q\n${clip}\n${matrix}\n/Bg Do\nQ\n`),
  );
  return { geometry: page, drawing: drawingStream, image: streamOf(image) };
}

/** Resolve the closed T83 object and drawing profile from the PDF alone. */
export function readNormalizedBackgroundProfile(
  reader: PdfValueReader,
  remainingPages: number,
  remainingPixels: number,
  maxXrefEntries?: number,
) {
  const layout = readPdfLayout(reader, maxXrefEntries);
  fields(layout.trailer, ["Size", "Root"]);
  const catalog = objectAt(layout, layout.root.objectNumber);
  const catalogFields = fields(catalog.value, ["Type", "Pages"]);
  const treeNumber = ref(catalogFields("Pages"));
  const tree = objectAt(layout, treeNumber);
  fields(tree.value, ["Type", "Count", "Kids"]);
  if (
    layout.version !== "1.7" ||
    layout.root.objectNumber !== 2 ||
    treeNumber !== 1
  ) {
    invalid();
  }

  const { pages, pixels } = readPdfDocumentGeometry(
    reader,
    layout,
    remainingPages,
    remainingPixels,
  );
  if (layout.objects.size !== 2 + 3 * pages.length) {
    invalid();
  }
  let nextObject = 1;
  for (const number of layout.objects.keys()) {
    if (number !== nextObject++) {
      invalid();
    }
  }
  return {
    pages: pages.map((page, index) => readPage(reader, layout, page, index)),
    pixels,
  };
}

/** Reopen the exact T83 serialization and compare it to the writer evidence. */
export function readNormalizedPdfProfile(
  reader: PdfValueReader,
  sourcePages: readonly PdfPageGeometry[],
  writtenPages: WrittenPages,
  remainingPages: number,
  remainingPixels: number,
) {
  const { pages, pixels } = readNormalizedBackgroundProfile(
    reader,
    remainingPages,
    remainingPixels,
  );
  if (
    pages.length !== writtenPages.length ||
    pages.length !== sourcePages.length
  ) {
    invalid();
  }
  for (const [index, { geometry, image, drawing }] of pages.entries()) {
    const source = sourcePages[index];
    const written = writtenPages[index];
    const [, , width, height] = geometry.boxesInMillionths.media;
    if (
      geometry.objectNumber !== written.pageObjectNumber ||
      image.objectNumber !== written.imageObjectNumber ||
      drawing.objectNumber !== written.drawingObjectNumber ||
      geometry.pixelWidth !== source.pixelWidth ||
      geometry.pixelHeight !== source.pixelHeight ||
      width !== Math.round(source.widthPoints * 1_000_000) ||
      height !== Math.round(source.heightPoints * 1_000_000)
    ) {
      invalid();
    }
    requireStream(reader, drawing, written.drawing);
    requireStream(reader, image, written.image);
  }
  return {
    pages: Object.freeze(pages.map(({ geometry }) => geometry)),
    imageSpans: pages.map(({ image: { start, end } }) => ({ start, end })),
    drawingSpans: pages.map(({ drawing: { start, end } }) => ({ start, end })),
    pixels,
  };
}
