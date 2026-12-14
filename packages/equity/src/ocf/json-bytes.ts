import { types } from "node:util";
import {
  inspectOcfJson,
  OCF_VALIDATION_LIMITS as limits,
  type OcfJson,
} from "./json-input.ts";

export const OCF_JSON_MAX_BYTES = 8 * 1024 * 1024;

const diagnostics = {
  invalid_utf8: "OCF file must contain valid UTF-8.",
  invalid_json: "OCF file must contain one valid JSON value.",
  duplicate_key: "OCF JSON contains a duplicate object key.",
  unsafe_input: "OCF JSON contains an unsupported key or value.",
  input_limit: "OCF JSON exceeds an input limit.",
} as const;

type Code = keyof typeof diagnostics;
type Result =
  { ok: true; value: OcfJson } | { ok: false; code: Code; message: string };

const typedArrayPrototype: object = Object.getPrototypeOf(Uint8Array.prototype);

class ScanFailure {
  readonly code: Code;

  constructor(code: Code) {
    this.code = code;
  }
}

/** Decode one file before selecting and applying its official OCF schema. */
export function decodeOcfJsonBytes(bytes: Uint8Array): Result {
  const fail = (code: Code): Result => ({
    ok: false,
    code,
    message: diagnostics[code],
  });

  // Call the native view accessors without invoking properties on the supplied view.
  if (
    !types.isUint8Array(bytes) ||
    types.isSharedArrayBuffer(Reflect.get(typedArrayPrototype, "buffer", bytes))
  ) {
    return fail("unsafe_input");
  }
  if (
    Reflect.get(typedArrayPrototype, "byteLength", bytes) > OCF_JSON_MAX_BYTES
  ) {
    return fail("input_limit");
  }

  let source: string;
  try {
    // Preserve any BOM so that the JSON grammar can reject it outside a string.
    source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return fail("invalid_utf8");
  }

  try {
    scanJson(source);
    const value = JSON.parse(source) as OcfJson;
    const issue = inspectOcfJson(value);
    return issue ? fail(issue) : { ok: true, value };
  } catch (error) {
    if (error instanceof ScanFailure) return fail(error.code);
    if (error instanceof SyntaxError) return fail("invalid_json");
    throw error;
  }
}

// Check the original decimal spelling for a fractional remainder before rounding.
function exactSafeInteger(match: RegExpExecArray): boolean {
  const [token, whole, fraction = "", exponent = "0"] = match;
  let placesToRemove = fraction.length - Number(exponent);
  for (const digits of [fraction, whole]) {
    for (
      let index = digits.length - 1;
      index >= 0 && placesToRemove > 0;
      index--
    ) {
      if (digits[index] !== "0") return false;
      placesToRemove--;
    }
  }
  const value = Number(token);
  return Number.isSafeInteger(value) && !Object.is(value, -0);
}

function scanJson(source: string): void {
  const whitespace = /[ \t\r\n]*/y;
  const number = /-?(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?/y;
  const hexEscape = /[0-9a-fA-F]{4}/y;
  let cursor = 0;
  let nodes = 0;
  let textLength = 0;

  function skipWhitespace() {
    whitespace.lastIndex = cursor;
    whitespace.test(source);
    cursor = whitespace.lastIndex;
  }

  function take(character: string): boolean {
    if (source[cursor] !== character) return false;
    cursor++;
    return true;
  }

  function expect(character: string) {
    if (!take(character)) throw new ScanFailure("invalid_json");
  }

  function scanString() {
    expect('"');
    let length = 0;
    while (!take('"')) {
      if (cursor >= source.length || source.charCodeAt(cursor) < 32) {
        throw new ScanFailure("invalid_json");
      }
      if (take("\\")) {
        if (take("u")) {
          hexEscape.lastIndex = cursor;
          if (!hexEscape.test(source)) throw new ScanFailure("invalid_json");
          cursor = hexEscape.lastIndex;
        } else {
          const escaped = source[cursor++];
          if (!escaped || !'"\\/bfnrt'.includes(escaped)) {
            throw new ScanFailure("invalid_json");
          }
        }
      } else {
        cursor++;
      }
      if (++length > limits.stringLength || ++textLength > limits.textLength) {
        throw new ScanFailure("input_limit");
      }
    }
  }

  function scanObject(depth: number) {
    skipWhitespace();
    if (take("}")) return;
    const keys = new Set<string>();
    do {
      if (keys.size === limits.objectKeys) throw new ScanFailure("input_limit");
      skipWhitespace();
      const start = cursor;
      scanString();
      const key = JSON.parse(source.slice(start, cursor)) as string;
      if (keys.has(key)) throw new ScanFailure("duplicate_key");
      keys.add(key);
      skipWhitespace();
      expect(":");
      scanValue(depth + 1);
      skipWhitespace();
    } while (take(","));
    expect("}");
  }

  function scanArray(depth: number) {
    skipWhitespace();
    if (take("]")) return;
    let entries = 0;
    do {
      if (++entries > limits.arrayLength) throw new ScanFailure("input_limit");
      scanValue(depth + 1);
      skipWhitespace();
    } while (take(","));
    expect("]");
  }

  function scanValue(depth: number) {
    if (depth > limits.depth || ++nodes > limits.nodes) {
      throw new ScanFailure("input_limit");
    }
    skipWhitespace();
    if (take("{")) return scanObject(depth);
    if (take("[")) return scanArray(depth);
    if (source[cursor] === '"') return scanString();
    for (const literal of ["true", "false", "null"]) {
      if (source.startsWith(literal, cursor)) {
        cursor += literal.length;
        return;
      }
    }
    number.lastIndex = cursor;
    const match = number.exec(source);
    if (!match) throw new ScanFailure("invalid_json");
    if (!exactSafeInteger(match)) throw new ScanFailure("unsafe_input");
    cursor = number.lastIndex;
  }

  scanValue(0);
  skipWhitespace();
  if (cursor !== source.length) throw new ScanFailure("invalid_json");
}
