# Bounded PDF values

The internal PDF value reader supplies exact byte offsets for the static profile in
[ADR 0028](decisions/0028-signing-pdf-tools.md) and the
[PDF signing contract](signing-pdf.md). Use one reader per file inside the isolated
processing job. Apply the stage and mode admission limits before creating it. The reader
copies the supplied nonempty ordinary `Uint8Array` view up to the 24 MiB standard-artifact
ceiling. Offsets are relative to that view, including when it starts partway through a buffer.

`read(start, end)` reads one value inside the supplied half-open bounds. Every value and
dictionary key reports its original inclusive start and exclusive end. Outer separators are
outside a value's span. A reference spans all the bytes from its object number through `R`.
`skipSeparators(start, end)` advances past the six PDF whitespace bytes and `%` comments
outside tokens. `copyBytes(start, end)` copies a bounded raw span from the same snapshot.
The caller supplies structural bounds from the file layout. A successful read establishes
one value and its end. The caller still checks trailing bytes and validates the header,
indirect object boundaries, cross-reference table, stream extents, trailer, graph and
current-file seal coverage.

## Syntax

- Names use printable ASCII outside `#hh` escapes. Escapes decode to single byte values,
  including escaped delimiters and non-ASCII bytes. Raw curly braces, empty names, NUL
  escapes and malformed escapes fail. Dictionary lookup uses case-sensitive decoded byte
  names. Duplicate keys fail even if their original spellings differ.
- Arrays and dictionaries may nest. Dictionaries require name keys and a value per key.
  `true`, `false` and `null` are the supported bare literal words.
- Integers use signed or unsigned decimal digits and must be safe integers. Dot forms such as
  `.5` and `1.` are finite reals even when their numeric value is integral. Exponents, missing
  digits and regular characters adjoining a numeric token fail. Use the integer kind for
  structural numbers and inspect the original span for any spelling requirements.
- References use positive object numbers and generation numbers from 0 to 65,535. Both use
  unsigned digits with no leading zeros. The two numbers and the exact `R` token have legal
  separators between them. References retain their numbers for later resolution.
- Literal strings allow balanced parentheses, PDF's defined backslash escapes, octal spellings
  and escaped line endings. Hex strings allow PDF whitespace and either case of hex digits,
  including odd digit counts. Strings retain their raw spans for later interpretation.
  The seal verifier separately checks the exact uppercase, padded
  [T19 reservation spelling](signing-reservation.md).

These choices follow PDF 2.0 clauses 7.2 and 7.3 and cover the selected Cantoo writer's
dictionary, array and hex-string forms, including `[ 0 … ]` and the full `/Contents`
reservation. Stream data, indirect object wrappers, file layout, reference resolution and
signature verification require separate readers and checks.
[PDF 2.0 syntax and errata](https://pdf-issues.pdfa.org/32000-2-2020/clause07.html) ·
[Cantoo array serialization](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/core/objects/PDFArray.ts) ·
[Dictionary serialization](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/core/objects/PDFDict.ts) ·
[Hex string serialization](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/core/objects/PDFHexString.ts)

## Bounds and failures

Limits are fixed at 32 nested containers or literal-string parentheses, 4,096 entries per
container, 64 bytes per bare word and 1,024 bytes after the name's slash. Each string token
and raw copy is capped at `PDF_SEAL_TOKEN_LENGTH` (65,538 bytes). Admission projections use
that same constant. Across all reads, the reader admits at most 100,000 values and dictionary
keys and at most the lesser of 12 times the file length plus 64 and 67,108,864 work units.
Byte probes, including lookahead and separator scans, copied bytes and range operations use
the shared work budget. A failed lookup retains its work charge.

Malformed values and invalid views or bounds produce `invalid_pdf_value`. Exhausted parser
budgets produce `pdf_value_limit`. Both are fixed failures without source content. This
change adds zero configuration settings or dependencies. The module and tests use the
repository's AGPL-3.0-or-later licence.
