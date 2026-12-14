import { types } from "node:util";
import {
  inspectOcfJson,
  isForbiddenOcfKey,
  isUnsafeOcfText,
  OCF_VALIDATION_LIMITS as fileLimits,
  type OcfJson,
} from "./json-input.ts";

export const OCF_JSON_MAX_BYTES = 8 * 1024 * 1024;

// T47 section ceilings plus room for T48 response metadata and framing.
export const PROPOSAL_JSON_MAX_BYTES =
  8 * 1024 * 1024 + 2 * 1024 * 1024 + 64 * 1024 + 64 * 1024;

type Limits = Record<keyof typeof fileLimits, number>;

const proposalLimits: Limits = {
  ...fileLimits,
  depth: fileLimits.depth + 2, // Response root and the objects array.
  // At least two JSON bytes per value, apart from the single root token.
  // The 8 MiB objects section dominates. T59 caps evidence at 100,000
  // values and the remaining two allowances are 64 KiB each.
  nodes: 4_400_000,
  textLength: PROPOSAL_JSON_MAX_BYTES,
};

const fileDiagnostics = {
  invalid_utf8: "OCF file must contain valid UTF-8.",
  invalid_json: "OCF file must contain one valid JSON value.",
  duplicate_key: "OCF JSON contains a duplicate object key.",
  unsafe_input: "OCF JSON contains an unsupported key or value.",
  input_limit: "OCF JSON exceeds an input limit.",
} as const;

type Code = keyof typeof fileDiagnostics;

const proposalDiagnostics: Record<Code, string> = {
  invalid_utf8: "Equity response must contain valid UTF-8.",
  invalid_json: "Equity response must contain one valid JSON value.",
  duplicate_key: "Equity response contains a duplicate object key.",
  unsafe_input: "Equity response contains an unsupported key or value.",
  input_limit: "Equity response exceeds an input limit.",
};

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
  return decodeJsonBytes(bytes, "file");
}

/** Decode one scalar Equity RPC response before applying its read contract. */
export function decodeProposalJsonBytes(bytes: Uint8Array): Result {
  return decodeJsonBytes(bytes, "proposal");
}

function decodeJsonBytes(bytes: Uint8Array, kind: "file" | "proposal"): Result {
  const isProposal = kind === "proposal";
  const diagnostics = isProposal ? proposalDiagnostics : fileDiagnostics;
  const maxBytes = isProposal ? PROPOSAL_JSON_MAX_BYTES : OCF_JSON_MAX_BYTES;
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
  if (Reflect.get(typedArrayPrototype, "byteLength", bytes) > maxBytes) {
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
    scanJson(source, isProposal ? proposalLimits : fileLimits, isProposal);
    const value = JSON.parse(source) as OcfJson;
    // Preserve the order of diagnostics from the original OCF file guard.
    const issue = isProposal ? undefined : inspectOcfJson(value);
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

function scanJson(source: string, limits: Limits, checkDecodedText: boolean) {
  const whitespace = /[ \t\r\n]*/y;
  const number = /-?(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?/y;
  const hexEscape = /[0-9a-fA-F]{4}/y;
  const literals = ["true", "false", "null"];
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
    let hasUnicodeEscape = false;
    while (!take('"')) {
      if (cursor >= source.length || source.charCodeAt(cursor) < 32) {
        throw new ScanFailure("invalid_json");
      }
      if (take("\\")) {
        if (take("u")) {
          hasUnicodeEscape = true;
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
    return hasUnicodeEscape;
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
      if (
        checkDecodedText &&
        (isForbiddenOcfKey(key) || isUnsafeOcfText(key))
      ) {
        throw new ScanFailure("unsafe_input");
      }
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
    if (source[cursor] === '"') {
      const start = cursor;
      const hasUnicodeEscape = scanString();
      // Fatal UTF-8 and the JSON grammar already exclude raw surrogates and
      // NUL. Only Unicode escapes can introduce them in a string value.
      if (
        checkDecodedText &&
        hasUnicodeEscape &&
        isUnsafeOcfText(JSON.parse(source.slice(start, cursor)) as string)
      ) {
        throw new ScanFailure("unsafe_input");
      }
      return;
    }
    for (const literal of literals) {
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
