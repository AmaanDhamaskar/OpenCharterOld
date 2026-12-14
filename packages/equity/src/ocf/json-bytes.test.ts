import { describe, expect, it } from "vitest";
import { validateOcfFile } from "../validation.ts";
import { decodeOcfJsonBytes, OCF_JSON_MAX_BYTES } from "./json-bytes.ts";
import { OCF_VALIDATION_LIMITS as limits } from "./json-input.ts";

const encoder = new TextEncoder();
const decode = (source: string) => decodeOcfJsonBytes(encoder.encode(source));

describe("OCF JSON byte decoding", () => {
  it("decodes one independent value with exact strings and ordered arrays", () => {
    const source = Buffer.from(
      String.raw` {"amount":"+9007199254740993.000100","items":[true,null,false],"text":"x\"\\\/\b\f\n\r\t\uD83D\uDE80é","key":"__proto__"} `,
    );
    const result = decodeOcfJsonBytes(source);
    source.fill(0);
    expect(result).toEqual({
      ok: true,
      value: {
        amount: "+9007199254740993.000100",
        items: [true, null, false],
        text: 'x"\\/\b\f\n\r\t🚀é',
        key: "__proto__",
      },
    });
    expect(decode("\t\r\n null \t")).toEqual({ ok: true, value: null });
  });

  it.each([
    "",
    " ",
    "\ufeffnull",
    "\u00a0null",
    "{} {}",
    "truefalse",
    "[1,]",
    "[1 2]",
    '{"a":1,}',
    '{"a" 1}',
    "{a:1}",
    '{"a":',
    '"unterminated',
    '"\\',
    String.raw`"\v"`,
    String.raw`"\x40"`,
    String.raw`"\u12"`,
    String.raw`"\u123g"`,
    '"line\nbreak"',
    '"\u0000"',
    "01",
    "+1",
    ".1",
    "1.",
    "1e+",
    "NaN",
  ])("rejects invalid JSON syntax %#", (source) => {
    expect(decode(source)).toEqual({
      ok: false,
      code: "invalid_json",
      message: "OCF file must contain one valid JSON value.",
    });
  });

  it.each([
    [[0x80]],
    [[0xc0, 0xaf]],
    [[0xe2, 0x28, 0xa1]],
    [[0xed, 0xa0, 0x80]],
    [[0xf4, 0x90, 0x80, 0x80]],
    [[0xf0, 0x9f, 0x9a]],
  ])("rejects malformed UTF-8 %#", (sequence) => {
    expect(decodeOcfJsonBytes(Uint8Array.of(0x22, ...sequence))).toMatchObject({
      ok: false,
      code: "invalid_utf8",
    });
  });

  it("checks the byte length of the view and denies oversized or truncated files", () => {
    const contents = new Uint8Array(OCF_JSON_MAX_BYTES + 2).fill(0x20);
    const tail = encoder.encode('"🚀"');
    contents.set(tail, contents.length - tail.length);
    expect(decodeOcfJsonBytes(contents.subarray(2))).toEqual({
      ok: true,
      value: "🚀",
    });
    expect(decodeOcfJsonBytes(contents.subarray(1))).toMatchObject({
      code: "input_limit",
    });
    expect(
      decodeOcfJsonBytes(contents.subarray(2, contents.length - 2)),
    ).toMatchObject({
      code: "invalid_utf8",
    });
  });

  it("avoids supplied accessors and requires a non-shared byte view", () => {
    const view = encoder.encode("null");
    for (const name of ["byteLength", "buffer"]) {
      Object.defineProperty(view, name, {
        get() {
          throw new Error("unexpected accessor call");
        },
      });
    }
    expect(decodeOcfJsonBytes(view)).toEqual({ ok: true, value: null });
    expect(decodeOcfJsonBytes(new Proxy(view, {}))).toMatchObject({
      code: "unsafe_input",
    });
    expect(
      decodeOcfJsonBytes(new Uint8Array(new SharedArrayBuffer(4))),
    ).toMatchObject({
      code: "unsafe_input",
    });
  });

  it.each([
    '{"x":"first","x":"second"}',
    String.raw`{"outer":[{"x":1,"\u0078":2}]}`,
    String.raw`{"🚀":1,"\uD83D\uDE80":2}`,
    String.raw`{"\n":1,"\u000a":2}`,
  ])(
    "rejects duplicate decoded keys without echoing the input %#",
    (source) => {
      expect(decode(source)).toEqual({
        ok: false,
        code: "duplicate_key",
        message: "OCF JSON contains a duplicate object key.",
      });
    },
  );

  it("keeps independent object key sets and distinct Unicode sequences", () => {
    expect(decode('[{"x":1},{"x":2,"é":3,"e\u0301":4}]')).toEqual({
      ok: true,
      value: [{ x: 1 }, { x: 2, é: 3, ["e\u0301"]: 4 }],
    });
  });

  it.each([
    "__proto__",
    "prototype",
    "constructor",
    "$schema",
    "$id",
    "$ref",
    "$defs",
    String.raw`\u005f_proto__`,
    String.raw`\u0024ref`,
    String.raw`\ud800`,
    String.raw`\u0000`,
  ])("rejects unsafe property names %#", (key) => {
    expect(decode(`{"outer":{"${key}":1}}`)).toMatchObject({
      code: "unsafe_input",
    });
  });

  it.each([
    String.raw`"\ud800"`,
    String.raw`"\udc00"`,
    String.raw`"\ud800x\udc00"`,
    String.raw`"text\u0000"`,
  ])("rejects unsafe decoded text %#", (source) => {
    expect(decode(source)).toMatchObject({ code: "unsafe_input" });
  });

  it.each([
    ["9007199254740991", Number.MAX_SAFE_INTEGER],
    ["-9007199254740991", Number.MIN_SAFE_INTEGER],
    ["90071992547409910e-1", Number.MAX_SAFE_INTEGER],
    ["-900719925474099.1E+1", Number.MIN_SAFE_INTEGER],
    ["1000.0e-3", 1],
    ["0.0001e04", 1],
    ["1.0000", 1],
    ["0e+999999999999999999999999", 0],
  ])("accepts the exact safe integer %s", (source, value) => {
    expect(decode(source)).toEqual({ ok: true, value });
  });

  it.each([
    "9007199254740992",
    "-9007199254740992",
    "9.007199254740992e15",
    "9007199254740990.9",
    "-9007199254740990.9",
    "1.00000000000000000000001",
    "100.00000000000000000000001e-2",
    "-0",
    "-0.0E-400",
    "1e309",
    "1e-400",
    "-1e-400",
    "1e+999999999999999999999999",
    "1e-999999999999999999999999",
  ])("rejects the unsafe number %s", (source) => {
    expect(decode(source)).toEqual({
      ok: false,
      code: "unsafe_input",
      message: "OCF JSON contains an unsupported key or value.",
    });
  });

  it("bounds depth before parsing deeper values", () => {
    const nested = (depth: number) =>
      "[".repeat(depth) + "null" + "]".repeat(depth);
    expect(decode(nested(limits.depth)).ok).toBe(true);
    expect(decode(nested(limits.depth + 1))).toMatchObject({
      code: "input_limit",
    });
    expect(decode(nested(100_000))).toMatchObject({ code: "input_limit" });
  });

  it("bounds array entries and total values", () => {
    const maxArray = Array<string>(limits.arrayLength).fill("0").join(",");
    expect(decode(`[${maxArray}]`).ok).toBe(true);
    expect(decode(`[${maxArray},0]`)).toMatchObject({ code: "input_limit" });
    const prefix = `[${maxArray}],`.repeat(9);
    // One root array and ten child arrays are also values.
    const tail = Array<string>(limits.nodes - 9 * limits.arrayLength - 11)
      .fill("0")
      .join(",");
    expect(decode(`[${prefix}[${tail}]]`).ok).toBe(true);
    expect(decode(`[${prefix}[${tail},0]]`)).toMatchObject({
      code: "input_limit",
    });
  });

  it("bounds object fields", () => {
    const fields = Array.from(
      { length: limits.objectKeys },
      (_, index) => `"k${index}":null`,
    ).join(",");
    expect(decode(`{${fields}}`).ok).toBe(true);
    expect(decode(`{${fields},"extra":null}`)).toMatchObject({
      code: "input_limit",
    });
  });

  it("bounds decoded UTF-16 units in strings and keys", () => {
    const astral = "🚀".repeat(limits.stringLength / 2);
    expect(decode(`"${astral}"`).ok).toBe(true);
    expect(decode(`"${astral}a"`)).toMatchObject({ code: "input_limit" });
    const escaped = String.raw`\u0061`.repeat(limits.stringLength);
    expect(decode(`{"${escaped}":0}`).ok).toBe(true);
    expect(decode(`{"${escaped}a":0}`)).toMatchObject({ code: "input_limit" });
  });

  it("bounds total decoded text including keys", () => {
    const full = "a".repeat(limits.stringLength);
    const key = "total";
    const chunks = Array<string>(
      limits.textLength / limits.stringLength - 1,
    ).fill(full);
    const last = full.slice(key.length);
    expect(decode(JSON.stringify({ [key]: [...chunks, last] })).ok).toBe(true);
    expect(
      decode(JSON.stringify({ [key]: [...chunks, last + "a"] })),
    ).toMatchObject({
      code: "input_limit",
    });
  });

  it("passes an unmodified value to the offline file validator", () => {
    const file = {
      file_type: "OCF_TRANSACTIONS_FILE",
      items: [
        {
          id: "tx-fixture",
          date: "2024-03-01",
          security_id: "security-fixture",
          object_type: "TX_STOCK_ISSUANCE",
          custom_id: "certificate-fixture",
          stakeholder_id: "holder-fixture",
          stock_class_id: "stock-fixture",
          share_price: { amount: "+1.2300", currency: "USD" },
          quantity: "9007199254740993.0000000001",
          security_law_exemptions: [],
          stock_legend_ids: [],
        },
      ],
    };
    const decoded = decode(JSON.stringify(file));
    expect(decoded).toEqual({ ok: true, value: file });
    if (!decoded.ok) throw new Error("fixture decoding failed");
    const validated = validateOcfFile("OCF_TRANSACTIONS_FILE", decoded.value);
    expect(validated.ok && validated.value).toBe(decoded.value);
  });
});
