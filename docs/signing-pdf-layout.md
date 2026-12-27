# Single-revision PDF layout

The internal layout reader proves the serialized boundaries required by [ADR 0028](decisions/0028-signing-pdf-tools.md)
and the [PDF signing contract](signing-pdf.md). Create one [bounded PDF value reader](signing-pdf-values.md)
per file in the isolated job. Apply the stage and mode's admission limits first, including
the 8 MiB source ceiling and the 16 MiB sealed or 24 MiB standard artifact ceiling.
Use that same reader for later byte checks so all offsets refer to one stable snapshot.

## Supported layout

- The exact header starts at byte zero and declares PDF 1.4 through 1.7. It can be followed
  immediately by one binary marker comment with at least four bytes in the range 128–255.
  Other gaps outside values and streams contain only spaces, horizontal tabs and line endings.
  The value reader handles comments within values and before the object's value.
- Each indirect object starts at its indexed offset on a new line and has a canonical
  `number 0 obj` header line, one bounded value and an exact `endobj`. The cross-reference
  table covers the objects in full even when the serialized object order differs from
  the table order. The next offset bounds each object, and every byte between objects
  must be layout whitespace.
- The single classic table uses 20-byte rows. LF or CR rows require a space after the
  status letter. CRLF rows omit that space. Contiguous, ascending subsections cover
  the whole range from the standard object-zero free sentinel through `/Size - 1`.
  All other entries are in use at generation zero. Sparse tables and other free entries
  fall outside this profile. The table admits up to 16,384 entries including the sentinel.
  Structural lines are capped at 32 bytes before their line ending.
- The trailer contains a direct unsigned `/Size` and one `/Root` reference to an indexed
  non-stream catalog dictionary. Optional `/Info` points to a non-stream dictionary
  and optional `/ID` contains two strings. The closing `startxref`, canonical decimal offset
  and `%%EOF` each occupy a line. The marker may have one closing line ending. The reader
  anchors at this final boundary, checks the two preceding lines, then follows the exact
  offset to the table. It rejects previous or hybrid revisions and encrypted trailers.
- Streams use a dictionary with one directly serialized, canonical unsigned `/Length`.
  LF or CRLF terminates the `stream` keyword and separates the last payload byte from
  `endstream`. The length is checked within the object's indexed span before jumping to
  the boundary. Payload bytes are opaque. The profile rejects external stream storage,
  crypt filters, object streams, cross-reference streams and linearization. A top-level
  dictionary's optional `/Type` and a stream's optional filter names must be direct.
- All references in serialized values and the trailer must name existing generation-zero
  objects. This check walks nested values without following reference edges, so cycles
  do not expand the work.

The profile covers the classic form used by the selected Cantoo writer for newly
created, unencrypted documents saved without object streams. It accepts the writer's
binary marker, fixed-width xref rows, LF stream boundaries and final marker without
a newline. [PDF syntax and file structure](https://pdf-issues.pdfa.org/32000-2-2020/clause07.html) ·
[Cantoo classic writer](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/core/writers/PDFWriter.ts) ·
[Cross-reference rows](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/core/document/PDFCrossRefSection.ts) ·
[Stream serialization](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/core/objects/PDFStream.ts)

## Offsets and downstream checks

`readPdfLayout(reader)` returns file length, header version, the xref, `startxref` and
EOF offsets, the parsed trailer and root reference, and a map of objects in serialized
byte order. Object spans start at the object number and end immediately after
`endobj`, excluding whitespace. Stream spans cover only the payload. Both are
half-open, as are the original value and key spans carried from the value reader.
Consumers can use the reader's bounded byte copies for later comparisons.

Success supplies the layout for further checks. Graph policy separately covers pages,
forms, signatures, actions, name trees, filters and resource limits. Rendering requires
agreement between the inspector and renderer inside the appropriate isolation boundary.
The independent PDFBox pass uses strict parsing and compares the final export's
reachable signature and covered ranges with the serialized positions. Those checks,
CMS verification and release authorization occur separately.

Malformed or unsupported layouts fail with the fixed `invalid_pdf_layout` code. Exhausted
xref or shared value budgets fail with `pdf_layout_limit`. Failures carry no input data.
This task adds zero configuration settings and dependencies. The modules and tests use
the repository's AGPL-3.0-or-later licence.
