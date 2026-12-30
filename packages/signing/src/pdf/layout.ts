// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  invalidLayout,
  matchesWord,
  PdfLayoutError,
  readDirectUnsigned,
  readLayoutLine,
  readPrecedingLayoutLine,
  readUnsignedDecimal,
  skipLayoutWhitespace,
  startsLine,
  stripLineEnding,
} from "./layout-syntax.ts";
import { PdfValueError, type PdfValue, type PdfValueReader } from "./values.ts";

export const PDF_LAYOUT_MAX_XREF_ENTRIES = 16_384;
const xrefRowBytes = 20;
const trailerKeys = new Set(["Size", "Root", "Info", "ID"]);

type Dictionary = Extract<PdfValue, { kind: "dictionary" }>;
type Reference = Extract<PdfValue, { kind: "reference" }>;
type Span = Readonly<{ start: number; end: number }>;

type IndirectObject = Readonly<{
  objectNumber: number;
  start: number;
  end: number;
  value: PdfValue;
  stream?: Span;
}>;

export type PdfLayout = Readonly<{
  byteLength: number;
  version: string;
  xrefStart: number;
  trailer: Dictionary;
  startXrefStart: number;
  eofStart: number;
  root: Reference;
  objects: ReadonlyMap<number, IndirectObject>;
}>;

const layoutReaders = new WeakMap<PdfLayout, PdfValueReader>();

export function isPdfLayoutForReader(
  layout: PdfLayout,
  reader: PdfValueReader,
): boolean {
  return layoutReaders.get(layout) === reader;
}

function readHeader(reader: PdfValueReader) {
  const line = readLayoutLine(reader, 0, reader.byteLength);
  if (!/^%PDF-1\.[4-7]$/.test(line.text)) {
    return invalidLayout();
  }
  let bodyStart = line.next;
  if (bodyStart < reader.byteLength && reader.byteAt(bodyStart) === 0x25) {
    const marker = readLayoutLine(reader, bodyStart, reader.byteLength);
    if (!/^%[\x80-\xff]{4,}$/.test(marker.text)) {
      return invalidLayout();
    }
    bodyStart = marker.next;
  }
  return { version: line.text.slice(5), bodyStart };
}

function readFooter(reader: PdfValueReader) {
  const end = stripLineEnding(reader, reader.byteLength);
  const eofStart = end - "%%EOF".length;
  if (!matchesWord(reader, eofStart, end, "%%EOF")) {
    return invalidLayout();
  }
  // Work back only over two bounded lines anchored to the final marker.
  const offset = readPrecedingLayoutLine(reader, eofStart);
  const startXref = readPrecedingLayoutLine(reader, offset.start);
  const xrefStart = readUnsignedDecimal(offset.text);
  if (startXref.text !== "startxref" || xrefStart >= startXref.start) {
    return invalidLayout();
  }
  return { xrefStart, startXrefStart: startXref.start, eofStart };
}

function readXref(
  reader: PdfValueReader,
  start: number,
  end: number,
  maxXrefEntries: number,
) {
  const header = readLayoutLine(reader, start, end);
  if (header.text !== "xref") {
    return invalidLayout();
  }

  const offsets: number[] = [];
  let position = header.next;
  for (;;) {
    const line = readLayoutLine(reader, position, end);
    position = line.next;
    if (line.text === "trailer" && offsets.length > 1) {
      return { offsets, trailerStart: position };
    }
    if (/^[ \t]*$/.test(line.text)) {
      continue;
    }
    const section = /^(0|[1-9][0-9]*) ([1-9][0-9]*)$/.exec(line.text);
    if (!section || readUnsignedDecimal(section[1]) !== offsets.length) {
      return invalidLayout();
    }
    const count = readUnsignedDecimal(section[2]);
    if (count > maxXrefEntries - offsets.length) {
      throw new PdfLayoutError("pdf_layout_limit");
    }

    for (let index = 0; index < count; index += 1) {
      const row = readLayoutLine(reader, position, end);
      const entry = /^([0-9]{10}) ([0-9]{5}) ([fn]) ?$/.exec(row.text);
      if (!entry || row.next - position !== xrefRowBytes) {
        return invalidLayout();
      }
      const offset = Number(entry[1]);
      if (offsets.length === 0) {
        if (offset !== 0 || entry[2] !== "65535" || entry[3] !== "f") {
          return invalidLayout();
        }
      } else if (entry[2] !== "00000" || entry[3] !== "n") {
        return invalidLayout();
      }
      offsets.push(offset);
      position = row.next;
    }
  }
}

function readTrailer(
  reader: PdfValueReader,
  start: number,
  end: number,
  size: number,
) {
  const valueStart = skipLayoutWhitespace(reader, start, end);
  const trailer = reader.read(valueStart, end);
  if (
    trailer.kind !== "dictionary" ||
    trailer.start !== valueStart ||
    skipLayoutWhitespace(reader, trailer.end, end) !== end ||
    readDirectUnsigned(reader, trailer.entries.get("Size")?.value) !== size
  ) {
    return invalidLayout();
  }
  for (const key of trailer.entries.keys()) {
    if (!trailerKeys.has(key)) {
      return invalidLayout();
    }
  }
  const root = trailer.entries.get("Root")?.value;
  const info = trailer.entries.get("Info")?.value;
  const id = trailer.entries.get("ID")?.value;
  if (
    root?.kind !== "reference" ||
    (info !== undefined && info.kind !== "reference") ||
    (id !== undefined &&
      (id.kind !== "array" ||
        id.items.length !== 2 ||
        id.items.some(
          ({ kind }) => kind !== "hex_string" && kind !== "literal_string",
        )))
  ) {
    return invalidLayout();
  }
  return { trailer, root, info };
}

function checkObjectType(value: PdfValue) {
  if (value.kind !== "dictionary") {
    return;
  }
  const type = value.entries.get("Type")?.value;
  if (
    value.entries.has("Linearized") ||
    (type !== undefined &&
      (type.kind !== "name" || type.name === "XRef" || type.name === "ObjStm"))
  ) {
    invalidLayout();
  }
}

function readStreamLineEnding(
  reader: PdfValueReader,
  start: number,
  end: number,
): number {
  if (matchesWord(reader, start, end, "\r\n")) {
    return start + 2;
  }
  if (matchesWord(reader, start, end, "\n")) {
    return start + 1;
  }
  return invalidLayout();
}

function readStream(
  reader: PdfValueReader,
  value: PdfValue,
  keywordStart: number,
  end: number,
) {
  if (
    value.kind !== "dictionary" ||
    value.entries.has("F") ||
    value.entries.has("FFilter") ||
    value.entries.has("FDecodeParms")
  ) {
    return invalidLayout();
  }
  const filter = value.entries.get("Filter")?.value;
  if (filter !== undefined) {
    const filters = filter.kind === "array" ? filter.items : [filter];
    if (filters.some((item) => item.kind !== "name" || item.name === "Crypt")) {
      return invalidLayout();
    }
  }
  const length = readDirectUnsigned(reader, value.entries.get("Length")?.value);
  const start = readStreamLineEnding(reader, keywordStart + 6, end);
  if (length > end - start) {
    return invalidLayout();
  }
  const streamEnd = start + length;
  const marker = readStreamLineEnding(reader, streamEnd, end);
  if (!matchesWord(reader, marker, end, "endstream")) {
    return invalidLayout();
  }
  return { stream: { start, end: streamEnd }, markerEnd: marker + 9 };
}

function readObject(
  reader: PdfValueReader,
  objectNumber: number,
  start: number,
  end: number,
): IndirectObject {
  if (start >= end || !startsLine(reader, start)) {
    return invalidLayout();
  }
  const header = readLayoutLine(reader, start, end);
  if (header.text !== String(objectNumber) + " 0 obj") {
    return invalidLayout();
  }
  const value = reader.read(header.next, end);
  checkObjectType(value);
  let marker = skipLayoutWhitespace(reader, value.end, end);
  if (marker === value.end) {
    return invalidLayout();
  }

  let stream: Span | undefined;
  if (matchesWord(reader, marker, end, "stream")) {
    const parsed = readStream(reader, value, marker, end);
    stream = parsed.stream;
    marker = skipLayoutWhitespace(reader, parsed.markerEnd, end);
    if (marker === parsed.markerEnd) {
      return invalidLayout();
    }
  }

  const afterObject = marker + 6;
  if (
    !matchesWord(reader, marker, end, "endobj") ||
    afterObject >= end ||
    skipLayoutWhitespace(reader, afterObject, end) !== end
  ) {
    return invalidLayout();
  }
  return { objectNumber, start, end: afterObject, value, stream };
}

function checkReferences(
  value: PdfValue,
  objects: ReadonlyMap<number, IndirectObject>,
): void {
  switch (value.kind) {
    case "reference":
      if (value.generation !== 0 || !objects.has(value.objectNumber)) {
        invalidLayout();
      }
      break;
    case "dictionary":
      for (const entry of value.entries.values()) {
        checkReferences(entry.value, objects);
      }
      break;
    case "array":
      for (const item of value.items) {
        checkReferences(item, objects);
      }
      break;
  }
}

/** Prove the complete serialized layout. The xref limit includes object zero. */
export function readPdfLayout(
  reader: PdfValueReader,
  maxXrefEntries = PDF_LAYOUT_MAX_XREF_ENTRIES,
): PdfLayout {
  if (!Number.isSafeInteger(maxXrefEntries) || maxXrefEntries < 1) {
    throw new PdfLayoutError("pdf_layout_limit");
  }
  try {
    const { version, bodyStart } = readHeader(reader);
    const footer = readFooter(reader);
    const { xrefStart, startXrefStart } = footer;
    if (xrefStart <= bodyStart || !startsLine(reader, xrefStart)) {
      return invalidLayout();
    }
    const { offsets, trailerStart } = readXref(
      reader,
      xrefStart,
      startXrefStart,
      Math.min(maxXrefEntries, PDF_LAYOUT_MAX_XREF_ENTRIES),
    );
    const { trailer, root, info } = readTrailer(
      reader,
      trailerStart,
      startXrefStart,
      offsets.length,
    );

    const indexed = offsets.slice(1).map((start, index) => ({
      objectNumber: index + 1,
      start,
    }));
    indexed.sort((left, right) => left.start - right.start);
    if (
      indexed[0].start < bodyStart ||
      indexed[indexed.length - 1].start >= xrefStart ||
      skipLayoutWhitespace(reader, bodyStart, indexed[0].start) !==
        indexed[0].start
    ) {
      return invalidLayout();
    }

    const objects = new Map<number, IndirectObject>();
    for (const [index, { objectNumber, start }] of indexed.entries()) {
      const end = indexed[index + 1]?.start ?? xrefStart;
      objects.set(objectNumber, readObject(reader, objectNumber, start, end));
    }

    checkReferences(trailer, objects);
    for (const { value } of objects.values()) {
      checkReferences(value, objects);
    }

    const catalog = objects.get(root.objectNumber);
    const catalogType =
      catalog?.value.kind === "dictionary"
        ? catalog.value.entries.get("Type")?.value
        : undefined;
    const infoObject = info && objects.get(info.objectNumber);
    if (
      catalog?.stream ||
      catalogType?.kind !== "name" ||
      catalogType.name !== "Catalog" ||
      (infoObject &&
        (infoObject.stream || infoObject.value.kind !== "dictionary"))
    ) {
      return invalidLayout();
    }

    const layout = {
      byteLength: reader.byteLength,
      version,
      ...footer,
      trailer,
      root,
      objects,
    };
    layoutReaders.set(layout, reader);
    return layout;
  } catch (error) {
    if (error instanceof PdfValueError) {
      throw new PdfLayoutError(
        error.code === "pdf_value_limit"
          ? "pdf_layout_limit"
          : "invalid_pdf_layout",
      );
    }
    throw error;
  }
}
