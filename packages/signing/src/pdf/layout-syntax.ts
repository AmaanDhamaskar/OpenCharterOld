// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PdfValue, PdfValueReader } from "./values.ts";

const maxLineBytes = 32;

export class PdfLayoutError extends Error {
  readonly code: "invalid_pdf_layout" | "pdf_layout_limit";

  constructor(code: PdfLayoutError["code"]) {
    super(code);
    this.name = "PdfLayoutError";
    this.code = code;
  }
}

export function invalidLayout(): never {
  throw new PdfLayoutError("invalid_pdf_layout");
}

function isLineEnd(byte: number): boolean {
  return byte === 0x0a || byte === 0x0d;
}

export function startsLine(reader: PdfValueReader, offset: number): boolean {
  return offset > 0 && isLineEnd(reader.byteAt(offset - 1));
}

export function skipLayoutWhitespace(
  reader: PdfValueReader,
  start: number,
  end: number,
): number {
  let position = start;
  while (position < end) {
    const byte = reader.byteAt(position);
    if (byte !== 0x20 && byte !== 0x09 && !isLineEnd(byte)) {
      break;
    }
    position += 1;
  }
  return position;
}

export function matchesWord(
  reader: PdfValueReader,
  start: number,
  end: number,
  word: string,
): boolean {
  if (start < 0 || end - start < word.length) {
    return false;
  }
  for (let index = 0; index < word.length; index += 1) {
    if (reader.byteAt(start + index) !== word.charCodeAt(index)) {
      return false;
    }
  }
  return true;
}

export function readLayoutLine(
  reader: PdfValueReader,
  start: number,
  end: number,
): { text: string; next: number } {
  for (
    let position = start;
    position < end && position - start <= maxLineBytes;
    position += 1
  ) {
    const byte = reader.byteAt(position);
    if (isLineEnd(byte)) {
      const crlf =
        byte === 0x0d &&
        position + 1 < end &&
        reader.byteAt(position + 1) === 0x0a;
      return {
        text: String.fromCharCode(...reader.copyBytes(start, position)),
        next: position + (crlf ? 2 : 1),
      };
    }
  }
  return invalidLayout();
}

export function stripLineEnding(reader: PdfValueReader, end: number): number {
  if (!startsLine(reader, end)) {
    return end;
  }
  if (
    end >= 2 &&
    reader.byteAt(end - 1) === 0x0a &&
    reader.byteAt(end - 2) === 0x0d
  ) {
    return end - 2;
  }
  return end - 1;
}

export function readPrecedingLayoutLine(reader: PdfValueReader, next: number) {
  const end = stripLineEnding(reader, next);
  if (end === next) {
    return invalidLayout();
  }
  let start = end;
  while (start > 0 && !startsLine(reader, start)) {
    start -= 1;
    if (end - start > maxLineBytes) {
      return invalidLayout();
    }
  }
  return {
    start,
    text: String.fromCharCode(...reader.copyBytes(start, end)),
  };
}

export function readUnsignedDecimal(text: string): number {
  const value = Number(text);
  if (!/^(?:0|[1-9][0-9]*)$/.test(text) || !Number.isSafeInteger(value)) {
    return invalidLayout();
  }
  return value;
}

export function readDirectUnsigned(
  reader: PdfValueReader,
  value: PdfValue | undefined,
): number {
  if (
    value?.kind !== "integer" ||
    value.value < 0 ||
    value.end - value.start > 16
  ) {
    return invalidLayout();
  }
  return readUnsignedDecimal(
    String.fromCharCode(...reader.copyBytes(value.start, value.end)),
  );
}
