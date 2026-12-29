// SPDX-License-Identifier: AGPL-3.0-or-later

import { isPdfJobAborted } from "./job-cancellation.ts";
import type { PdfLayout } from "./layout.ts";
import { readPdfSourceResources } from "./source-resources.ts";
import { pdfStreamLimits } from "./streams.ts";
import type { PdfValueReader } from "./values.ts";

export const pdfSourceOperatorLimits = Object.freeze({
  bytes: pdfStreamLimits.decodedBytes,
  streams: 8_192,
  operators: 100_000,
  transforms: 16_384,
  glyphs: 100_000,
  imagePixels: 32_000_000,
  paintArea: 64_000_000,
});

const maxCoordinate = 1_048_576;
const maxDepth = 16;
const maxGlyphsPerString = 1_024;
const maxOperands = 6;
const numberPattern = /^[+-]?(?:[0-9]+(?:\.[0-9]{0,4})?|\.[0-9]{1,4})$/;

type Usage = Record<keyof typeof pdfSourceOperatorLimits, number>;
type Spend = (key: keyof Usage, units: number) => void;
type Resources = Awaited<ReturnType<typeof readPdfSourceResources>>;
type Options = Parameters<typeof readPdfSourceResources>[2] & {
  operatorLimits?: Partial<Usage>;
};
type Matrix = readonly [number, number, number, number, number, number];
type Operand = number | string | { glyphs: number };
type Text = { size: number; x: number; y: number; positioned: boolean };

export class PdfSourceOperatorError extends Error {
  readonly code:
    | "invalid_pdf_source_operators"
    | "pdf_source_operator_limit"
    | "processing_unavailable";

  constructor(code: PdfSourceOperatorError["code"]) {
    super(code);
    this.name = "PdfSourceOperatorError";
    this.code = code;
  }
}

function invalid(): never {
  throw new PdfSourceOperatorError("invalid_pdf_source_operators");
}

function limit(): never {
  throw new PdfSourceOperatorError("pdf_source_operator_limit");
}

function whitespace(byte: number): boolean {
  return byte === 32 || byte === 9 || byte === 10 || byte === 13;
}

function hex(byte: number): number {
  if (byte >= 48 && byte <= 57) {
    return byte - 48;
  }
  const lower = byte | 32;
  return lower >= 97 && lower <= 102 ? lower - 87 : invalid();
}

function printable(byte: number): void {
  if (byte < 32 || byte > 126) {
    invalid();
  }
}

class Tokens {
  #position = 0;
  readonly #bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
  }

  #peek(): number {
    return this.#bytes[this.#position] ?? -1;
  }

  #take(): number {
    const byte = this.#peek();
    this.#position += 1;
    return byte;
  }

  #word(): string {
    let word = "";
    for (;;) {
      const byte = this.#peek();
      const char = String.fromCharCode(byte);
      if (byte < 0 || whitespace(byte) || "()<>[]{}/%".includes(char)) {
        return word;
      }
      printable(byte);
      if (word.length === 64) {
        limit();
      }
      word += char;
      this.#position += 1;
    }
  }

  #string(literal: boolean): { glyphs: number } {
    let depth = 1;
    let glyphs = 0;
    for (;;) {
      let byte = this.#take();
      if (literal) {
        if (byte === 41 && --depth === 0) {
          break;
        }
        if (byte === 40 && ++depth > maxDepth) {
          limit();
        }
        if (byte === 92) {
          byte = this.#take();
          if (byte >= 48 && byte <= 55) {
            const second = this.#take() - 48;
            const third = this.#take() - 48;
            if (second < 0 || second > 7 || third < 0 || third > 7) {
              invalid();
            }
            byte = (byte - 48) * 64 + second * 8 + third;
          } else if (byte !== 40 && byte !== 41 && byte !== 92) {
            invalid();
          }
        }
      } else {
        if (byte === 62) {
          break;
        }
        if (whitespace(byte)) {
          continue;
        }
        const high = hex(byte);
        while (whitespace(this.#peek())) {
          this.#position += 1;
        }
        byte = high * 16 + hex(this.#take());
      }
      printable(byte);
      if (++glyphs > maxGlyphsPerString) {
        limit();
      }
    }
    return { glyphs };
  }

  next(): Operand | { operator: string } | undefined {
    for (;;) {
      const byte = this.#peek();
      if (byte === -1) {
        return undefined;
      }
      if (whitespace(byte)) {
        this.#position += 1;
      } else if (byte === 37) {
        this.#position += 1;
        while (this.#peek() !== 10 && this.#peek() !== 13) {
          const comment = this.#take();
          if (comment !== 9) {
            printable(comment);
          }
        }
      } else {
        break;
      }
    }

    const byte = this.#peek();
    if (byte === 40 || byte === 60) {
      this.#position += 1;
      return this.#string(byte === 40);
    }
    if (byte === 47) {
      this.#position += 1;
      const name = this.#word().replace(
        /#([0-9a-fA-F]{2})/g,
        (_, digits: string) => String.fromCharCode(Number.parseInt(digits, 16)),
      );
      return /^[A-Za-z0-9_.+-]+$/.test(name) ? name : invalid();
    }
    const word = this.#word();
    if (!numberPattern.test(word)) {
      return { operator: word };
    }
    const number = Number(word);
    return Math.abs(number) <= 32_768 ? number : limit();
  }
}

const identity: Matrix = [1, 0, 0, 1, 0, 0];

function checkedMatrix(matrix: Matrix): Matrix {
  const [a, b, c, d, e, f] = matrix;
  const diagonal = b === 0 && c === 0 && a !== 0 && d !== 0;
  const quarterTurn = a === 0 && d === 0 && b !== 0 && c !== 0;
  if (!diagonal && !quarterTurn) {
    return invalid();
  }
  for (const scale of [a || b, c || d]) {
    if (Math.abs(scale) < 1 / 256 || Math.abs(scale) > 4_096) {
      limit();
    }
  }
  if (Math.abs(e) > maxCoordinate || Math.abs(f) > maxCoordinate) {
    limit();
  }
  return matrix;
}

function concatenate(current: Matrix, next: Matrix): Matrix {
  const [a, b, c, d, e, f] = current;
  const [g, h, i, j, k, l] = checkedMatrix(next);
  return checkedMatrix([
    a * g + c * h,
    b * g + d * h,
    a * i + c * j,
    b * i + d * j,
    a * k + c * l + e,
    b * k + d * l + f,
  ]);
}

function area(
  matrix: Matrix,
  x: number,
  y: number,
  w: number,
  h: number,
): number {
  const [a, b, c, d, e, f] = matrix;
  const width = Math.abs(a * w) + Math.abs(c * h);
  const height = Math.abs(b * w) + Math.abs(d * h);
  if (
    Math.abs(x) + w > maxCoordinate ||
    Math.abs(y) + h > maxCoordinate ||
    Math.abs(a * x + c * y + e) + width > maxCoordinate ||
    Math.abs(b * x + d * y + f) + height > maxCoordinate
  ) {
    limit();
  }
  return (Math.ceil(width) + 1) * (Math.ceil(height) + 1);
}

const operandsFor = {
  q: "",
  Q: "",
  cm: "nnnnnn",
  Do: "r",
  BT: "",
  ET: "",
  Tf: "rn",
  Tm: "nnnnnn",
  Td: "nn",
  Tj: "s",
} as const;

function checkStream(
  bytes: Uint8Array,
  page: Resources["pages"][number],
  spend: Spend,
): void {
  const stack: Matrix[] = [];
  const operands: Operand[] = [];
  let matrix = identity;
  let text: Text | undefined;
  const tokens = new Tokens(bytes);
  for (let token = tokens.next(); token !== undefined; token = tokens.next()) {
    if (typeof token !== "object" || !("operator" in token)) {
      if (operands.length === maxOperands) {
        invalid();
      }
      operands.push(token);
      continue;
    }

    const { operator } = token;
    if (!Object.hasOwn(operandsFor, operator)) {
      invalid();
    }
    const signature = operandsFor[operator as keyof typeof operandsFor];
    if (
      operands.length !== signature.length ||
      !operands.every((operand, index) => {
        const kind = typeof operand;
        const expected =
          kind === "number" ? "n" : kind === "string" ? "r" : "s";
        return signature[index] === expected;
      })
    ) {
      invalid();
    }
    spend("operators", 1);

    if (text) {
      switch (operator) {
        case "ET":
          text = undefined;
          break;
        case "Tf": {
          const [name, size] = operands as [string, number];
          if (!page.fonts.has(name) || size < 1 || size > 144) {
            invalid();
          }
          text.size = size;
          break;
        }
        case "Tm": {
          const [a, b, c, d, x, y] = operands as number[];
          if (a !== 1 || b !== 0 || c !== 0 || d !== 1) {
            invalid();
          }
          spend("transforms", 1);
          area(matrix, x, y, 0, 0);
          text.x = x;
          text.y = y;
          text.positioned = true;
          break;
        }
        case "Td": {
          const [x, y] = operands as number[];
          spend("transforms", 1);
          text.x += x;
          text.y += y;
          area(matrix, text.x, text.y, 0, 0);
          text.positioned = true;
          break;
        }
        case "Tj": {
          const [{ glyphs }] = operands as [{ glyphs: number }];
          if (text.size === 0 || !text.positioned) {
            invalid();
          }
          spend("glyphs", glyphs);
          if (glyphs > 0) {
            const padding = 2 * text.size;
            spend(
              "paintArea",
              area(
                matrix,
                text.x - padding,
                text.y - padding,
                (glyphs + 2) * padding,
                2 * padding,
              ),
            );
          }
          text.positioned = false;
          break;
        }
        default:
          invalid();
      }
    } else {
      switch (operator) {
        case "q":
          if (stack.length === maxDepth) {
            limit();
          }
          stack.push(matrix);
          break;
        case "Q":
          matrix = stack.pop() ?? invalid();
          break;
        case "cm": {
          if (stack.length === 0) {
            invalid();
          }
          spend("transforms", 1);
          const [a, b, c, d, x, y] = operands as number[];
          matrix = concatenate(matrix, [a, b, c, d, x, y]);
          break;
        }
        case "Do": {
          const image = page.images.get(operands[0] as string) ?? invalid();
          spend("imagePixels", image.pixels);
          spend("paintArea", area(matrix, 0, 0, 1, 1));
          break;
        }
        case "BT":
          text = { size: 0, x: 0, y: 0, positioned: true };
          break;
        default:
          invalid();
      }
    }
    operands.length = 0;
  }
  if (operands.length || stack.length || text) {
    invalid();
  }
}

/** Check every content stream occurrence against the resources of its page. */
export async function readPdfSourceOperators(
  reader: PdfValueReader,
  layout: PdfLayout,
  { operatorLimits, ...streamOptions }: Options = {},
) {
  const usage: Usage = {
    bytes: 0,
    streams: 0,
    operators: 0,
    transforms: 0,
    glyphs: 0,
    imagePixels: 0,
    paintArea: 0,
  };
  const budget: Usage = { ...pdfSourceOperatorLimits };
  for (const key of Object.keys(pdfSourceOperatorLimits) as (keyof Usage)[]) {
    const ceiling = operatorLimits?.[key];
    if (ceiling !== undefined) {
      if (
        !Number.isSafeInteger(ceiling) ||
        ceiling < 0 ||
        ceiling > pdfSourceOperatorLimits[key]
      ) {
        limit();
      }
      budget[key] = ceiling;
    }
  }
  const spend: Spend = (key, units) => {
    if (units > budget[key] - usage[key]) {
      limit();
    }
    usage[key] += units;
  };

  const source = await readPdfSourceResources(reader, layout, streamOptions);
  if (isPdfJobAborted(streamOptions.signal)) {
    throw new PdfSourceOperatorError("processing_unavailable");
  }
  for (const page of source.pages) {
    for (const id of page.contentStreamIds) {
      const bytes = source.streams.get(id) ?? invalid();
      spend("streams", 1);
      spend("bytes", bytes.length);
      if (
        page.contentStreamIds.length > 1 &&
        bytes.length > 0 &&
        bytes.at(-1) !== 10
      ) {
        invalid();
      }
      checkStream(bytes, page, spend);
    }
  }
  return { ...source, operatorUsage: Object.freeze(usage) };
}
