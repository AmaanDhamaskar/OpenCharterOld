# Decoding OCF JSON bytes

The internal `decodeOcfJsonBytes(bytes)` function in `packages/equity/src/ocf/json-bytes.ts`
accepts one `Uint8Array` view, including a Node.js `Buffer`. Use file bytes backed by an ordinary
array buffer. The decoder reads the supplied view synchronously and returns
`{ ok: true, value }` with a JSON value independent of the input bytes. A rejection returns
`{ ok: false, code, message }`. The fixed codes are `invalid_utf8`, `invalid_json`,
`duplicate_key`, `unsafe_input` and `input_limit`.

Run this function on each file before calling `validateOcfFile(expectedFileType, value)` on a
successful result. Choose the expected file type from the package structure and apply the manifest,
integrity and cross-file checks in the package decoder. [Offline OCF validation](decisions/0016-ocf-validation.md)

## Limits

| Measure | Inclusive maximum |
| --- | ---: |
| Bytes per file | 8 MiB (8,388,608 bytes) |
| Edges from the root to any value | 40 |
| Values, including the root and each container | 100,000 |
| Entries per array | 10,000 |
| Fields per object | 128 |
| UTF-16 code units per key or string value | 16,384 |
| UTF-16 code units across all keys and string values | 4,194,304 |

The byte cap applies before UTF-8 decoding. UTF-8 must be well formed and the text must contain
exactly one JSON value. A leading byte-order mark is rejected by the JSON grammar. The decoder scans
the original tokens and checks the decoded resource limits before materializing the complete value.
Object keys are compared after JSON escape decoding, with no Unicode normalization. Text checks
reject NUL and unpaired surrogates. The decoded guard also rejects `__proto__`, `prototype`,
`constructor`, `$schema`, `$id`, `$ref` and `$defs` as property names.

Numbers must denote exact integers in the range −9,007,199,254,740,991 through
9,007,199,254,740,991. Fraction and exponent spellings are accepted when their exact mathematical
value meets that rule. Negative zero is rejected. JSON string values preserve their decoded content,
including signs, leading or trailing zeros and precision in OCF decimal strings.

The decoder uses the existing Node.js 24 runtime and the shared OCF JSON guard. It introduces no
dependencies, configuration, I/O, callbacks or public package export. Its code is covered by the
application's AGPL-3.0-or-later licence.

## Equity RPC responses

In the same internal module, `decodeProposalJsonBytes(bytes)` accepts the raw UTF-8 bytes of one
scalar JSON result from the T48 proposal and receipt reads or the T22 decision RPC. Call it before
any transport JSON parser can round numeric tokens or discard duplicate keys. It uses the same
result shape and failure codes as the file decoder, with fixed messages for Equity responses.

| Measure | Inclusive maximum |
| --- | ---: |
| Response bytes (`PROPOSAL_JSON_MAX_BYTES`) | 10,616,832 |
| Edges from the response root to any value | 42 |
| Values, including the root and each container | 4,400,000 |
| Entries per array | 10,000 |
| Fields per object | 128 |
| UTF-16 code units per key or string value | 16,384 |
| UTF-16 code units across all keys and string values | 10,616,832 |

The byte budget reserves 8 MiB for objects, 2 MiB for evidence, 64 KiB for import context and
64 KiB for framing and metadata. The extra depth accommodates the response root and its objects
array. The aggregate value cap covers at most 4,194,304 values in an 8 MiB JSON objects section
(at least two bytes per value except for one byte of the root), the 100,000 values allowed by T59
for evidence, and the values in context and framing. The UTF-16 aggregate ceiling follows from the
wire byte cap because UTF-8 and JSON escapes use at least one byte per decoded code unit.

The scanner applies the same grammar, duplicate-key and exact-integer checks as the file decoder.
It checks unsafe keys and decoded Unicode before parsing the complete response. The original OCF
file limits still apply when decoding each file in an import. An RPC response carries a flattened
objects array, with the original files validated at import time.

T72 applies the separate queue and decision receipt contracts to decoded values. T60 applies the
full pending or execution response contract, validates each OCF object, enforces the individual
PostgreSQL JSONB section limits, and verifies the digests against independently expected values.
These internal callers use the existing runtime and licence.
