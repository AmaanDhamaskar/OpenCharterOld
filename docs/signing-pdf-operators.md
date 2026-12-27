# Static source PDF drawing instructions

In the isolated processing job, call `readPdfSourceOperators(reader, layout)` with the
original reader and its validated single-revision layout. The gate runs
[resource mapping](signing-pdf-resources.md) and
[stream admission](signing-pdf-streams.md) on the same snapshot. It checks each occurrence of
each content stream against the page's effective resources. Success returns the admitted
page maps and unchanged decoded bytes with resource, stream and operator usage.
Treat the outputs as read-only and keep them only for the current document.

## Supported syntax and state

| Operators | Operands and conditions |
| --- | --- |
| `q`, `Q` | Save and restore graphics state to a depth of 16. |
| `cm` | Six numbers inside a saved graphics state. The input and composed matrices allow axis scaling, reflection and quarter turns. Each nonzero linear component has magnitude 1/256 to 4,096. |
| `Do` | One name from this page's image map. |
| `BT`, `ET` | Begin and end one text object without operands. |
| `Tf` | One name from this page's font map and a size from 1 to 144. Select a font within each text object before showing text. |
| `Tm`, `Td` | Six numbers for an identity matrix plus translation, or two numbers for a relative line translation. |
| `Tj` | One printable WinAnsi string. Start at the text origin or at a position established by `Tm` or `Td`. After each show, set the position before showing again. |

Numbers are signed or unsigned decimals with up to four fraction digits and magnitude
at most 32,768. Bound words to 64 bytes and pending operands to six. Bound accumulated
translations and the extents of draws, before and after transformation, to magnitude 1,048,576. Names allow
ASCII letters, digits, dot, underscore, plus and minus after decoding two-digit `#xx`
escapes. Resolve each operand in its typed page map. Admit only bytes 0x20 through 0x7E
in text, with up to 1,024 bytes per string. Literal strings allow nested parentheses
to depth 16 and escapes for parentheses, backslash and exactly three octal digits.
Hex strings require complete byte pairs and allow space, tab, CR and LF as separators.

Space, tab, CR and LF separate tokens. A comment uses printable ASCII or tab and
ends at a CR or LF within the same stream. Each stream must finish with balanced
graphics and text state and no pending string or operands. In a page with
multiple stream references, each nonempty stream must end with LF to separate
adjacent tokens even in a renderer that concatenates streams. The supported
state-changing operations restore or reinitialize the relevant state within each stream.
The allowlist excludes inline images, array operands, clipping and all other operators.

## Document work limits

| Budget | Per source PDF |
| --- | ---: |
| Content bytes scanned | 32 MiB |
| Content stream occurrences | 8,192 |
| Operators | 100,000 |
| Transforms | 16,384 |
| Text bytes shown | 100,000 |
| Source image pixels drawn | 32,000,000 |
| Estimated paint area in page units | 64,000,000 |

Charge bytes and one stream unit before scanning, one unit per operator,
and one transform per `cm`, `Tm` or `Td`. Every image paint charges source
pixels and its transformed unit-square footprint. Nonempty text shows also
charge their transformed bounds, rounding up each dimension
and adding one unit to each. Text uses a conservative estimate of two em per
glyph with padding for the qualified fonts. Charge repeated draws, aliases and
shared streams again, even when a renderer caches them. The adapter must still
cap actual pixel work at the selected render scale, including overdraw, and
carry successful usage across the ordered document set. Internal callers may
tighten the inclusive ceilings with `operatorLimits`.

Source failures use fixed `invalid_pdf_source_operators` or
`pdf_source_operator_limit` codes. Earlier gates retain their fixed codes.
Discard the entire job on failure. This check adds no dependencies, deployment
configuration or runtime assets and uses the repository's AGPL-3.0-or-later licence.

Before activation, qualify Poppler and PDF.js in their separate isolated jobs
against this profile. Check that both honor the same stream order and boundaries,
page-local resource bindings, matrix composition, text position and printable glyphs.
Require the fixed licensed font assets and verify their glyph bounds and advances.
Compare admitted synthetic render controls at the selected geometry and scale.
Reject warnings, recovery, fallback, asset fetches and disagreements. Render the
original validated source inside the job, preserving its bytes.
[PDF signing contract](signing-pdf.md) ·
[PDF graphics](https://pdf-issues.pdfa.org/32000-2-2020/clause08.html) ·
[PDF text](https://pdf-issues.pdfa.org/32000-2-2020/clause09.html)
