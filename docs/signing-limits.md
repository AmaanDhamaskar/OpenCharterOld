# PDF limits for signing and secure send

[M4-T29](tasks/M4/M4-T29-pdf-limits.md) applies the
[PDF profile](signing-pdf.md#isolation-and-bounds) and
[sealed finalization decision](decisions/0033-sealed-finalization.md) to document sets in the
private worker and sealed browser lanes. Both use the internal browser-compatible helper in
`packages/signing/src/pdf/limits.ts`.

| Limit | Standard | Sealed |
| --- | ---: | ---: |
| Documents per set | 8 | 8 |
| Source bytes per PDF | 8 MiB | 8 MiB |
| Normalized, candidate or final bytes per PDF | 24 MiB | 16 MiB |
| Total bytes per set at each stage | 32 MiB | 32 MiB |
| Pages per PDF and per set at each stage | 128 and 200 | 128 and 200 |
| Render width and height | 4,096 pixels each | 4,096 pixels each |
| Pixels per render | 16,000,000 | 16,000,000 |

All limits are inclusive. Apply the byte and page ceilings to each ordered set independently.

## Project and measure each stage

- Call `checkPdfSetProjection` with the processing `mode`, the `stage` (`input`,
  `normalized`, `candidate` or `final`) and the ordered `documents`. Each entry takes
  `documentId`, `documentVersionId`, `pageCount` and `byteLength`. For a candidate or
  final projection, supply the length of the entire artifact excluding only the literal
  `/Contents` hex token. Include the signature dictionary, byte range, offsets and all other
  serialization overhead in that projection. The helper adds 65,538 bytes per
  document, covering two hex characters per byte of the 32 KiB reservation and both
  delimiters. Candidate and final lengths each include the full token even when the CMS
  occupies less than its reserved capacity. Success returns detached data with full
  lengths and set totals.
- Call `checkPdfRenderDimensions` with the actual integer pixel width and height from
  the validated page geometry before allocating each surface.
- Call `matchReviewedPdfSet` with the same set shape and the detached review returned by
  [`checkDocumentGrants`](signing-grants.md). Use full independently measured PDF lengths,
  including each candidate or final token. Use the draft plan's document array as the order
  and the reviewed source version for each slot. Match the measured page count for every
  document. A stage's immutable artifact and authenticated purpose require separate
  bindings. Keep the review projection unchanged from successful validation through use.

GUIDs are canonicalized to lowercase. A document or source version may occupy only one
slot in a set. Missing, extra and reordered slots fail. Results contain only fixed failure
codes on rejection. The helper consumes counts and references as data and leaves its inputs
untouched.

## Adapter responsibilities

The private worker and isolated browser adapters must independently count actual file
bytes and parse actual page counts inside their sandbox before accepting a set. Enforce
byte caps as bytes arrive and as the writer emits output. Reject impossible projections,
disagreement with the reviewed page counts, and any measured overflow. Apply separate
encrypted framing limits, including overhead, before decoding or buffering ciphertext.

Process one document and page at a time. Enforce cumulative render work and pixel budgets,
concurrency, parser depth, object visits, cross-reference entries, decompressed bytes and
per-stream limits. Bound scratch and buffered output. Start with the converter's
20-second maximum wall clock per invocation and bound total envelope work. Abort the
job and discard partial results on limit or sandbox failure. The helper checks numeric
metadata. PDF content safety, acceptable rendering, authenticated artifact identity and
current authorization require independent checks.

The ceilings are fixed by the current profile. This change adds no deployment settings
or dependencies. The code and tests use AGPL-3.0-or-later and reuse Zod under the MIT licence.
