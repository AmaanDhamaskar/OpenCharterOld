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

function requireStream(
  reader: PdfValueReader,
  object: IndirectObject,
  expected: Uint8Array,
) {
  const span = object.stream;
  if (!span || span.end - span.start !== expected.length) {
    invalid();
  }
  for (let index = 0; index < expected.length; index += 1) {
    if (reader.byteAt(span.start + index) !== expected[index]) {
      invalid();
    }
  }
}

function requirePage(
  reader: PdfValueReader,
  layout: PdfLayout,
  page: PdfPageGeometry,
  source: PdfPageGeometry,
  written: WrittenPages[number],
) {
  const { media, crop } = page.boxesInMillionths;
  const box = [
    0,
    0,
    Math.round(source.widthPoints * 1_000_000),
    Math.round(source.heightPoints * 1_000_000),
  ];
  if (
    page.objectNumber !== written.pageObjectNumber ||
    page.rotation !== 0 ||
    page.pixelWidth !== source.pixelWidth ||
    page.pixelHeight !== source.pixelHeight ||
    box.some((coordinate, index) => {
      return media[index] !== coordinate || crop[index] !== coordinate;
    })
  ) {
    invalid();
  }

  const pageObject = objectAt(layout, page.objectNumber);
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
  if (
    ref(xObjects("Bg")) !== written.imageObjectNumber ||
    ref(pageFields("Contents")) !== written.drawingObjectNumber
  ) {
    invalid();
  }

  const image = objectAt(layout, written.imageObjectNumber, true);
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
  const drawing = objectAt(layout, written.drawingObjectNumber, true);
  fields(drawing.value, ["Length"]);
  requireStream(reader, drawing, written.drawing);
  requireStream(reader, image, written.image);
}

/** Reopen the exact T83 serialization and account for every object and stream. */
export function readNormalizedPdfProfile(
  reader: PdfValueReader,
  sourcePages: readonly PdfPageGeometry[],
  writtenPages: WrittenPages,
  remainingPages: number,
  remainingPixels: number,
) {
  const layout = readPdfLayout(reader);
  fields(layout.trailer, ["Size", "Root"]);
  const catalog = objectAt(layout, layout.root.objectNumber);
  const catalogFields = fields(catalog.value, ["Type", "Pages"]);
  const treeNumber = ref(catalogFields("Pages"));
  const tree = objectAt(layout, treeNumber);
  fields(tree.value, ["Type", "Count", "Kids"]);

  const roles = new Set([layout.root.objectNumber, treeNumber]);
  for (const page of writtenPages) {
    roles.add(page.pageObjectNumber);
    roles.add(page.imageObjectNumber);
    roles.add(page.drawingObjectNumber);
  }
  if (
    layout.version !== "1.7" ||
    writtenPages.length !== sourcePages.length ||
    roles.size !== 2 + 3 * writtenPages.length ||
    roles.size !== layout.objects.size
  ) {
    invalid();
  }

  const { pages, pixels } = readPdfDocumentGeometry(
    reader,
    layout,
    remainingPages,
    remainingPixels,
  );
  if (pages.length !== writtenPages.length) {
    invalid();
  }
  for (const [index, page] of pages.entries()) {
    requirePage(reader, layout, page, sourcePages[index], writtenPages[index]);
  }
  return { pages, pixels };
}
