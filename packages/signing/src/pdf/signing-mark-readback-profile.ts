// SPDX-License-Identifier: AGPL-3.0-or-later

import type { readPdfFieldSetForReview } from "./field-coordinates.ts";
import { readPdfLayout, type PdfLayout } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  pdfGeometryPixelsPerDocument,
  readPdfDocumentGeometry,
} from "./page-geometry.ts";
import { readPdfSealStructure } from "./seal-location.ts";
import { createBlankSealReservation } from "./seal-reservation.ts";
import type { readSigningFieldBackgrounds } from "./signing-field-clearance.ts";
import type { createSigningMarkDrawingJob } from "./signing-mark-drawing.ts";
import type { PdfValue, PdfValueReader } from "./values.ts";

type DrawingJob = Extract<
  ReturnType<typeof createSigningMarkDrawingJob>,
  { success: true }
>;
type Handoff = Extract<
  Awaited<ReturnType<DrawingJob["build"]>>,
  { success: true }
>;
type Drawing = NonNullable<ReturnType<Handoff["read"]>>["documents"][number];
type Stencils = NonNullable<ReturnType<Handoff["readForReadback"]>>["stencils"];
type Mark = Stencils[number];
type Background = NonNullable<
  ReturnType<typeof readSigningFieldBackgrounds>
>[number];
type Document = NonNullable<
  ReturnType<typeof readPdfFieldSetForReview>
>["normalized"]["documents"][number];
type Span = Readonly<{ start: number; end: number }>;

export const readbackChunkBytes = 64 * 1024;

export class SigningMarkReadbackProfileError extends Error {
  constructor() {
    super("verification_failed");
    this.name = "SigningMarkReadbackProfileError";
  }
}

function invalid(): never {
  throw new SigningMarkReadbackProfileError();
}

function sameBytes(
  reader: PdfValueReader,
  start: number,
  expected: Uint8Array,
) {
  for (let index = 0; index < expected.length; index++) {
    if (reader.byteAt(start + index) !== expected[index]) invalid();
  }
}

function sameAscii(reader: PdfValueReader, start: number, expected: string) {
  for (let index = 0; index < expected.length; index++) {
    if (reader.byteAt(start + index) !== expected.charCodeAt(index)) invalid();
  }
}

function requireAsciiSpan(
  reader: PdfValueReader,
  start: number,
  end: number,
  expected: string,
) {
  if (end - start !== expected.length) invalid();
  sameAscii(reader, start, expected);
}

function fields(
  value: PdfValue | undefined,
  keys: readonly string[],
  ordered = false,
) {
  if (
    value?.kind !== "dictionary" ||
    value.entries.size !== keys.length ||
    keys.some((key) => !value.entries.has(key))
  ) {
    return invalid();
  }
  let index = 0;
  for (const [name, { key }] of value.entries) {
    if (
      key.end - key.start !== name.length + 1 ||
      (ordered && keys[index] !== name)
    ) {
      invalid();
    }
    index++;
  }
  return (key: string) => value.entries.get(key)?.value;
}

function objectAt(layout: PdfLayout, number: number) {
  const object = layout.objects.get(number);
  if (!object) return invalid();
  return object;
}

function dictionaryAt(
  layout: PdfLayout,
  number: number,
  keys: readonly string[],
) {
  const object = objectAt(layout, number);
  if (object.stream) return invalid();
  return fields(object.value, keys);
}

function reference(value: PdfValue | undefined, number: number) {
  if (
    value?.kind !== "reference" ||
    value.generation !== 0 ||
    value.objectNumber !== number
  ) {
    invalid();
  }
}

function name(value: PdfValue | undefined, expected: string) {
  if (
    value?.kind !== "name" ||
    value.name !== expected ||
    value.end - value.start !== expected.length + 1
  ) {
    invalid();
  }
}

function integer(value: PdfValue | undefined, expected: number) {
  if (value?.kind !== "integer" || value.value !== expected) invalid();
}

function boolean(value: PdfValue | undefined, expected: boolean) {
  if (value?.kind !== "boolean" || value.value !== expected) invalid();
}

function streamAt(layout: PdfLayout, number: number, keys: readonly string[]) {
  const { value, stream } = objectAt(layout, number);
  if (!stream) return invalid();
  return { stream, get: fields(value, [...keys, "Length"]) };
}

function readImage(
  layout: PdfLayout,
  number: number,
  page: Document["pages"][number],
) {
  const { stream, get } = streamAt(layout, number, [
    "Type",
    "Subtype",
    "Width",
    "Height",
    "ColorSpace",
    "BitsPerComponent",
    "Interpolate",
    "Filter",
  ]);
  name(get("Type"), "XObject");
  name(get("Subtype"), "Image");
  name(get("ColorSpace"), "DeviceRGB");
  name(get("Filter"), "FlateDecode");
  integer(get("Width"), page.pixelWidth);
  integer(get("Height"), page.pixelHeight);
  integer(get("BitsPerComponent"), 8);
  boolean(get("Interpolate"), false);
  return stream;
}

function requireMask(
  reader: PdfValueReader,
  layout: PdfLayout,
  number: number,
  mark: Mark,
) {
  const { stream, get } = streamAt(layout, number, [
    "Type",
    "Subtype",
    "ImageMask",
    "BitsPerComponent",
    "Decode",
    "Interpolate",
    "Width",
    "Height",
  ]);
  const { width, height, bytes } = mark;
  const decode = get("Decode");
  if (decode?.kind !== "array" || decode.items.length !== 2) invalid();
  name(get("Type"), "XObject");
  name(get("Subtype"), "Image");
  boolean(get("ImageMask"), true);
  integer(get("BitsPerComponent"), 1);
  integer(decode.items[0], 1);
  integer(decode.items[1], 0);
  boolean(get("Interpolate"), false);
  integer(get("Width"), width);
  integer(get("Height"), height);
  if (
    stream.end - stream.start !== Math.ceil(width / 8) * height ||
    stream.end - stream.start !== bytes.length
  ) {
    invalid();
  }
  sameBytes(reader, stream.start, bytes);
}

function requireDrawing(
  reader: PdfValueReader,
  { start, end }: Span,
  marks: readonly Mark[],
) {
  let offset = start;
  for (const { pdfClip: clip, pdfMatrix, reviewedOrdinal } of marks) {
    const rectangle = `${clip.x} ${clip.y} ${clip.width} ${clip.height}`;
    const matrix = pdfMatrix.join(" ");
    const commands = `q\n${rectangle} re W n\n0 g\n${matrix} cm\n/M${reviewedOrdinal} Do\nQ\n`;
    if (commands.length > end - offset) invalid();
    sameAscii(reader, offset, commands);
    offset += commands.length;
  }
  if (offset !== end) invalid();
}

function requireBlankSeal(
  reader: PdfValueReader,
  layout: PdfLayout,
  first: number,
) {
  dictionaryAt(layout, first, [
    "Type",
    "Filter",
    "SubFilter",
    "ByteRange",
    "Contents",
  ]);
  const field = dictionaryAt(layout, first + 1, ["FT", "T", "V"]);
  const form = dictionaryAt(layout, first + 2, ["Fields", "SigFlags"]);
  const label = field("T");
  const fields = form("Fields");
  if (
    fields?.kind !== "array" ||
    fields.items.length !== 1 ||
    label?.kind !== "literal_string" ||
    label.end - label.start !== "(OpenCharterSeal)".length
  ) {
    invalid();
  }
  sameAscii(reader, label.start, "(OpenCharterSeal)");
  reference(fields.items[0], first + 1);
  reference(field("V"), first);
  integer(form("SigFlags"), 3);

  const { reservation, range } = readPdfSealStructure(layout);
  const positions = [
    0,
    reservation.start,
    reservation.end,
    layout.byteLength - reservation.end,
  ];
  const width = String(pdfProcessingLimits.standardBytesPerArtifact).length;
  const operands = positions.map((offset) => String(offset).padEnd(width));
  requireAsciiSpan(reader, range.start, range.end, `[ ${operands.join(" ")} ]`);
  const blank = createBlankSealReservation();
  sameBytes(reader, reservation.start, blank);
}

function requireFraming(reader: PdfValueReader, layout: PdfLayout) {
  sameAscii(reader, 0, "%PDF-1.7\n%");
  sameBytes(reader, 10, Uint8Array.of(129, 129, 129, 129, 10, 10));
  const xref = `xref\n0 ${layout.objects.size + 1}\n0000000000 65535 f \n`;
  sameAscii(reader, layout.xrefStart, xref);
  let xrefRow = layout.xrefStart + xref.length;
  let next = 16;
  let number = 0;
  for (const {
    objectNumber,
    start,
    end,
    value,
    stream,
  } of layout.objects.values()) {
    if (objectNumber !== ++number || start !== next) invalid();
    requireAsciiSpan(reader, start, value.start, `${number} 0 obj\n`);
    requirePlainValue(reader, value);
    if (stream) {
      requireAsciiSpan(reader, value.end, stream.start, "\nstream\n");
      requireAsciiSpan(reader, stream.end, end, "\nendstream\nendobj");
    } else {
      requireAsciiSpan(reader, value.end, end, "\nendobj");
    }

    sameAscii(reader, end, "\n\n");
    next = end + 2;
    const offset = String(start).padStart(10, "0");
    const row = `${offset} 00000 n \n`;
    sameAscii(reader, xrefRow, row);
    xrefRow += row.length;
  }
  if (next !== layout.xrefStart) invalid();

  const { trailer } = layout;
  requireAsciiSpan(reader, xrefRow, trailer.start, "\ntrailer\n");
  requirePlainValue(reader, trailer);
  requireAsciiSpan(
    reader,
    trailer.end,
    layout.byteLength,
    `\n\nstartxref\n${layout.xrefStart}\n%%EOF`,
  );
}

function requirePlainValue(reader: PdfValueReader, { start, end }: Span) {
  for (let offset = start; offset < end; offset++) {
    if (reader.byteAt(offset) === 37) invalid();
  }
}

async function requireBackground(
  reader: PdfValueReader,
  { start, end }: Span,
  expected: Blob,
  requireCurrent: () => void,
) {
  if (end - start !== expected.size) invalid();
  for (let offset = 0; offset < expected.size; offset += readbackChunkBytes) {
    requireCurrent();
    const chunk = expected.slice(offset, offset + readbackChunkBytes);
    const bytes = new Uint8Array(await chunk.arrayBuffer());
    try {
      requireCurrent();
      sameBytes(reader, start + offset, bytes);
    } finally {
      bytes.fill(0);
    }
  }
}

export async function sameSigningMarkBackground(
  original: Blob,
  independent: Blob,
  requireCurrent: () => void,
) {
  if (original.size !== independent.size) {
    return false;
  }
  for (let start = 0; start < original.size; start += readbackChunkBytes) {
    requireCurrent();
    const end = start + readbackChunkBytes;
    const first = new Uint8Array(
      await original.slice(start, end).arrayBuffer(),
    );
    try {
      requireCurrent();
      const second = new Uint8Array(
        await independent.slice(start, end).arrayBuffer(),
      );
      try {
        requireCurrent();
        if (
          first.length !== second.length ||
          first.some((byte, i) => byte !== second[i])
        ) {
          return false;
        }
      } finally {
        second.fill(0);
      }
    } finally {
      first.fill(0);
    }
  }
  return true;
}

/** Compare one bounded snapshot to the independent authenticated page and stencil evidence. */
export async function checkMarkedPdfProfile(
  reader: PdfValueReader,
  {
    document,
    drawing,
    stencils,
    background,
    remainingSetObjects,
    blankSeal = false,
  }: Readonly<{
    document: Document;
    drawing: Drawing;
    stencils: Stencils;
    background: Background;
    remainingSetObjects: number;
    blankSeal?: boolean;
  }>,
  requireCurrent: () => void,
) {
  const layout = readPdfLayout(reader, remainingSetObjects + 1);
  requireFraming(reader, layout);
  fields(layout.trailer, ["Size", "Root"]);
  reference(layout.root, 2);
  const catalog = dictionaryAt(
    layout,
    2,
    blankSeal ? ["Type", "Pages", "AcroForm"] : ["Type", "Pages"],
  );
  name(catalog("Type"), "Catalog");
  reference(catalog("Pages"), 1);
  dictionaryAt(layout, 1, ["Type", "Count", "Kids"]);
  const { pages } = readPdfDocumentGeometry(
    reader,
    layout,
    document.pageCount,
    pdfGeometryPixelsPerDocument,
  );
  if (
    pages.length !== document.pageCount ||
    pages.length !== drawing.pages.length ||
    pages.length !== background.images.length ||
    pages.length !== background.drawings.length
  ) {
    invalid();
  }

  const marksByPage = new Map<number, Mark[]>();
  for (const mark of stencils) {
    if (mark.documentIndex !== drawing.documentSlot - 1) continue;
    if (
      mark.documentId !== document.documentId ||
      mark.documentVersionId !== document.documentVersionId ||
      mark.page < 1 ||
      mark.page > pages.length
    ) {
      invalid();
    }
    const marks = marksByPage.get(mark.page) ?? [];
    marks.push(mark);
    marksByPage.set(mark.page, marks);
  }

  let next = 3;
  const backgrounds = [];
  for (const [index, page] of pages.entries()) {
    requireCurrent();
    const measured = document.pages[index];
    const expected = drawing.pages[index];
    const marks = marksByPage.get(index + 1) ?? [];
    const box = [0, 0, measured.widthMillionths, measured.heightMillionths];
    const { media, crop } = page.boxesInMillionths;
    if (
      page.objectNumber !== next ||
      expected.pageNumber !== index + 1 ||
      expected.pageObjectNumber !== measured.objectNumber ||
      expected.masks.length !== marks.length ||
      page.rotation !== 0 ||
      box.some(
        (coordinate, i) => coordinate !== media[i] || coordinate !== crop[i],
      ) ||
      page.pixelWidth !== measured.pixelWidth ||
      page.pixelHeight !== measured.pixelHeight
    ) {
      invalid();
    }

    const pageValues = dictionaryAt(layout, next++, [
      "Type",
      "Parent",
      "MediaBox",
      "CropBox",
      "Resources",
      "Contents",
    ]);
    for (const key of ["MediaBox", "CropBox"]) {
      const value = pageValues(key);
      if (
        value?.kind !== "array" ||
        value.items.some(({ kind }) => kind !== "integer" && kind !== "real")
      ) {
        invalid();
      }
    }
    const resources = fields(pageValues("Resources"), ["XObject"]);
    const names = marks.map(({ reviewedOrdinal }) => `M${reviewedOrdinal}`);
    const images = fields(resources("XObject"), ["Bg", ...names], true);
    reference(images("Bg"), next);
    const image = readImage(layout, next++, measured);
    const backgroundNumber = next++;
    const backgroundDrawing = streamAt(layout, backgroundNumber, []).stream;
    backgrounds.push({ image, backgroundDrawing });

    const contents = pageValues("Contents");
    if (marks.length === 0) {
      reference(contents, backgroundNumber);
      continue;
    }
    for (const [index, mark] of marks.entries()) {
      const mask = expected.masks[index];
      if (
        mark.pageObjectNumber !== measured.objectNumber ||
        mark.reviewedOrdinal !== mask.reviewedOrdinal ||
        mark.fieldId !== mask.fieldId ||
        mark.bytes !== mask.bytes
      ) {
        invalid();
      }
      reference(images(names[index]), next);
      requireMask(reader, layout, next++, mark);
    }
    if (contents?.kind !== "array" || contents.items.length !== 2) invalid();
    reference(contents.items[0], backgroundNumber);
    reference(contents.items[1], next);
    requireDrawing(reader, streamAt(layout, next++, []).stream, marks);
  }

  if (blankSeal) {
    reference(catalog("AcroForm"), next + 2);
    requireBlankSeal(reader, layout, next);
    next += 3;
  }
  if (next !== layout.objects.size + 1) invalid();

  for (const [index, { image, backgroundDrawing }] of backgrounds.entries()) {
    await requireBackground(
      reader,
      image,
      background.images[index],
      requireCurrent,
    );
    await requireBackground(
      reader,
      backgroundDrawing,
      background.drawings[index],
      requireCurrent,
    );
  }
  requireCurrent();
  return pages;
}
