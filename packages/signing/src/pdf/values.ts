// SPDX-License-Identifier: AGPL-3.0-or-later

import { snapshotPdfBytes } from "./bytes.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { PDF_SEAL_TOKEN_LENGTH } from "./seal-reservation.ts";

const maxDepth = 32;
const maxEntries = 4_096;
const maxValues = 100_000;
const maxWordBytes = 64;
const maxNameBytes = 1_024;
const maxWork = 64 * 1024 * 1024;
const delimiters = "()<>[]/%";

type Span = Readonly<{ start: number; end: number }>;
type Cursor = { position: number; end: number };
type Name = Span & { kind: "name"; name: string };
type DictionaryEntry = Readonly<{ key: Name; value: PdfValue }>;

export type PdfValue = Span &
  (
    | Name
    | { kind: "array"; items: readonly PdfValue[] }
    | { kind: "dictionary"; entries: ReadonlyMap<string, DictionaryEntry> }
    | { kind: "reference"; objectNumber: number; generation: number }
    | { kind: "integer" | "real"; value: number }
    | { kind: "literal_string" | "hex_string" }
    | { kind: "boolean"; value: boolean }
    | { kind: "null" }
  );

export class PdfValueError extends Error {
  readonly code: "invalid_pdf_value" | "pdf_value_limit";

  constructor(code: PdfValueError["code"]) {
    super(code);
    this.name = "PdfValueError";
    this.code = code;
  }
}

function invalid(): never {
  throw new PdfValueError("invalid_pdf_value");
}

function limit(): never {
  throw new PdfValueError("pdf_value_limit");
}

function isWhitespace(byte: number): boolean {
  return (
    byte === 0 ||
    byte === 0x09 ||
    byte === 0x0a ||
    byte === 0x0c ||
    byte === 0x0d ||
    byte === 0x20
  );
}

function isBoundary(byte: number): boolean {
  return (
    byte === -1 ||
    isWhitespace(byte) ||
    delimiters.includes(String.fromCharCode(byte))
  );
}

function hexDigit(byte: number): number {
  if (byte >= 0x30 && byte <= 0x39) {
    return byte - 0x30;
  }
  const lower = byte | 0x20;
  return lower >= 0x61 && lower <= 0x66 ? lower - 0x61 + 10 : -1;
}

/** Keep one reader per file so all ranges share its snapshot and budgets. */
export class PdfValueReader {
  readonly #bytes: Uint8Array<ArrayBuffer>;
  #work: number;
  #values = maxValues;

  constructor(bytes: unknown) {
    const snapshot = snapshotPdfBytes(
      bytes,
      1,
      pdfProcessingLimits.standardBytesPerArtifact,
    );
    if (!snapshot) {
      invalid();
    }
    this.#bytes = snapshot;
    this.#work = Math.min(maxWork, 12 * snapshot.length + 64);
  }

  get byteLength(): number {
    return this.#bytes.length;
  }

  /** Expose the original snapshot as an immutable, detached PDF. */
  copyPdfBlob(): Blob {
    return Object.freeze(new Blob([this.#bytes], { type: "application/pdf" }));
  }

  clearPdfBytes(): void {
    this.#bytes.fill(0);
  }

  /** Read one structural byte from the same snapshot and shared work budget. */
  byteAt(offset: number): number {
    this.#cursor(offset, offset + 1);
    return this.#bytes[offset];
  }

  /** Read one value within [start, end). The result excludes outer separators. */
  read(start: number, end: number): PdfValue {
    return this.#readValue(this.#cursor(start, end), 0);
  }

  skipSeparators(start: number, end: number): number {
    const cursor = this.#cursor(start, end);
    this.#skipSeparators(cursor);
    return cursor.position;
  }

  /** Return a bounded copy of original bytes, including any token delimiters. */
  copyBytes(start: number, end: number): Uint8Array<ArrayBuffer> {
    this.#cursor(start, end);
    const length = end - start;
    if (length > PDF_SEAL_TOKEN_LENGTH) {
      limit();
    }
    this.#spend(length);
    return this.#bytes.slice(start, end);
  }

  #cursor(start: number, end: number): Cursor {
    this.#spend(1);
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end < start ||
      end > this.#bytes.length
    ) {
      invalid();
    }
    return { position: start, end };
  }

  #spend(count: number): void {
    if (count > this.#work) {
      limit();
    }
    this.#work -= count;
  }

  #countValue(): void {
    if (this.#values === 0) {
      limit();
    }
    this.#values -= 1;
  }

  #peek(cursor: Cursor, ahead = 0): number {
    this.#spend(1);
    const offset = cursor.position + ahead;
    return offset < cursor.end ? this.#bytes[offset] : -1;
  }

  #skipSeparators(cursor: Cursor): void {
    for (;;) {
      const byte = this.#peek(cursor);
      if (isWhitespace(byte)) {
        cursor.position += 1;
      } else if (byte === 0x25) {
        let next = this.#peek(cursor, 1);
        cursor.position += 1;
        while (next !== -1 && next !== 0x0a && next !== 0x0d) {
          cursor.position += 1;
          next = this.#peek(cursor);
        }
      } else {
        return;
      }
    }
  }

  #readValue(cursor: Cursor, depth: number): PdfValue {
    this.#countValue();
    this.#skipSeparators(cursor);
    const start = cursor.position;
    const first = String.fromCharCode(this.#peek(cursor));

    switch (first) {
      case "/":
        return this.#readName(cursor);
      case "[":
        return this.#readArray(cursor, depth);
      case "<":
        return this.#peek(cursor, 1) === 0x3c
          ? this.#readDictionary(cursor, depth)
          : this.#readHexString(cursor);
      case "(":
        return this.#readLiteralString(cursor);
    }

    const word = this.#readWord(cursor, maxWordBytes);
    const span = { start, end: cursor.position };
    if (word === "true" || word === "false") {
      return { ...span, kind: "boolean", value: word === "true" };
    }
    if (word === "null") {
      return { ...span, kind: "null" };
    }
    const value = Number(word);
    if (/^[+-]?[0-9]+$/.test(word) && Number.isSafeInteger(value)) {
      return (
        this.#readReference(cursor, start, word, value) ?? {
          ...span,
          kind: "integer",
          value,
        }
      );
    }
    if (
      /^[+-]?(?:[0-9]+\.[0-9]*|\.[0-9]+)$/.test(word) &&
      Number.isFinite(value)
    ) {
      return { ...span, kind: "real", value };
    }
    return invalid();
  }

  #readWord(cursor: Cursor, maxBytes: number): string {
    let word = "";
    let byte = this.#peek(cursor);
    while (!isBoundary(byte)) {
      if (word.length === maxBytes) {
        limit();
      }
      word += String.fromCharCode(byte);
      cursor.position += 1;
      byte = this.#peek(cursor);
    }
    return word;
  }

  #readReference(
    cursor: Cursor,
    start: number,
    objectWord: string,
    objectNumber: number,
  ): PdfValue | undefined {
    // Restore only the cursor on failed lookahead. Probes still cost work.
    const candidate = { ...cursor };
    this.#skipSeparators(candidate);
    if (!/^[0-9+.-]$/.test(String.fromCharCode(this.#peek(candidate)))) {
      return undefined;
    }
    const generationWord = this.#readWord(candidate, maxWordBytes);
    this.#skipSeparators(candidate);
    if (this.#peek(candidate) !== 0x52) {
      return undefined;
    }

    const generation = Number(generationWord);
    if (
      !/^[1-9][0-9]*$/.test(objectWord) ||
      !/^(?:0|[1-9][0-9]*)$/.test(generationWord) ||
      generation > 65_535 ||
      !isBoundary(this.#peek(candidate, 1))
    ) {
      invalid();
    }
    cursor.position = candidate.position + 1;
    return {
      start,
      end: cursor.position,
      kind: "reference",
      objectNumber,
      generation,
    };
  }

  #readName(cursor: Cursor): Name {
    const start = cursor.position;
    cursor.position += 1;
    const word = this.#readWord(cursor, maxNameBytes);
    if (word.length === 0) {
      invalid();
    }

    let name = "";
    for (let index = 0; index < word.length; index += 1) {
      const byte = word.charCodeAt(index);
      if (byte === 0x23) {
        const high = hexDigit(word.charCodeAt(index + 1));
        const low = hexDigit(word.charCodeAt(index + 2));
        if (high < 0 || low < 0 || (high === 0 && low === 0)) {
          invalid();
        }
        name += String.fromCharCode(high * 16 + low);
        index += 2;
      } else {
        if (byte < 0x21 || byte > 0x7e || byte === 0x7b || byte === 0x7d) {
          invalid();
        }
        name += word[index];
      }
    }
    return { start, end: cursor.position, kind: "name", name };
  }

  #readArray(cursor: Cursor, depth: number): PdfValue {
    if (depth === maxDepth) {
      limit();
    }
    const start = cursor.position;
    cursor.position += 1;
    const items: PdfValue[] = [];
    for (;;) {
      this.#skipSeparators(cursor);
      if (this.#peek(cursor) === 0x5d) {
        cursor.position += 1;
        return { start, end: cursor.position, kind: "array", items };
      }
      if (items.length === maxEntries) {
        limit();
      }
      items.push(this.#readValue(cursor, depth + 1));
    }
  }

  #readDictionary(cursor: Cursor, depth: number): PdfValue {
    if (depth === maxDepth) {
      limit();
    }
    const start = cursor.position;
    cursor.position += 2;
    const entries = new Map<string, DictionaryEntry>();
    for (;;) {
      this.#skipSeparators(cursor);
      const byte = this.#peek(cursor);
      if (byte === 0x3e && this.#peek(cursor, 1) === 0x3e) {
        cursor.position += 2;
        return { start, end: cursor.position, kind: "dictionary", entries };
      }
      if (byte !== 0x2f) {
        invalid();
      }
      if (entries.size === maxEntries) {
        limit();
      }
      this.#countValue();
      const key = this.#readName(cursor);
      if (entries.has(key.name)) {
        invalid();
      }
      entries.set(key.name, { key, value: this.#readValue(cursor, depth + 1) });
    }
  }

  #readHexString(cursor: Cursor): PdfValue {
    const start = cursor.position;
    cursor.position += 1;
    while (cursor.position - start < PDF_SEAL_TOKEN_LENGTH) {
      const byte = this.#peek(cursor);
      cursor.position += 1;
      if (byte === 0x3e) {
        return { start, end: cursor.position, kind: "hex_string" };
      }
      if (!isWhitespace(byte) && hexDigit(byte) < 0) {
        invalid();
      }
    }
    return limit();
  }

  #readLiteralString(cursor: Cursor): PdfValue {
    const start = cursor.position;
    cursor.position += 1;
    let depth = 1;
    while (cursor.position - start < PDF_SEAL_TOKEN_LENGTH) {
      const byte = this.#peek(cursor);
      cursor.position += 1;
      if (byte === -1) {
        invalid();
      }
      if (byte === 0x5c) {
        const escaped = String.fromCharCode(this.#peek(cursor));
        if (!"nrtbf()\\\r\n01234567".includes(escaped)) {
          invalid();
        }
        cursor.position += 1;
      } else if (byte === 0x28) {
        depth += 1;
        if (depth > maxDepth) {
          limit();
        }
      } else if (byte === 0x29) {
        depth -= 1;
        if (depth === 0) {
          return { start, end: cursor.position, kind: "literal_string" };
        }
      }
    }
    return limit();
  }
}
