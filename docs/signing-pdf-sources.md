# Static unsigned PDF source structure

Use the internal `readPdfSourceStructure(layout)` check in the isolated standard or
sealed processing job. Apply the per-source byte limit before building a validated
single-revision layout from the original reader snapshot. The check uses the ordered
page tree and returns its page identities and inherited values for later gates.
[ADR 0028](decisions/0028-signing-pdf-tools.md) ·
[PDF signing contract](signing-pdf.md) ·
[Layout reader](signing-pdf-layout.md) ·
[Page tree](signing-pdf-pages.md) ·
[PDF document structure](https://pdf-issues.pdfa.org/32000-2-2020/clause07.html)

## Permitted document keys

- The trailer uses the layout reader's `/Size`, `/Root`, optional `/Info` and optional
  `/ID` profile. The root catalog allows `/Type /Catalog` and `/Pages` only.
- `/Pages` allows `/Type`, `/Kids`, `/Count`, `/Parent` on non-root nodes,
  and the inheritable `/MediaBox`, `/CropBox`, `/Rotate` and `/Resources`.
  A `/Page` allows `/Type`, `/Parent`, the same inheritable keys, optional
  `/UserUnit 1`, and optional `/Contents`. Box values are four numbers.
  Rotation is an integer. Geometry and pixel limits are checked separately.
  Contents may reference one stream, or be a direct or singly referenced
  ordered array of stream references. An omitted contents entry or an empty
  array describes a blank page.
- The optional trailer `/Info` dictionary permits only descriptive `/Title`,
  `/Author`, `/Subject`, `/Keywords`, `/Creator`, `/Producer`, `/CreationDate`,
  and `/ModDate` strings and optional `/Trapped` with the name `/True`, `/False`
  or `/Unknown`. Strings stay opaque. The source profile excludes metadata streams.

The profile rejects alternate catalogs, viewer controls, actions, scripts,
annotations, forms and empty signature fields, prior signatures and timestamps,
file specifications, external references, attachments, rich media and optional
content. Keys and names are compared after the value reader decodes their escapes.
Literal strings, hex strings and opaque stream payloads carry data and are never
searched for structural tokens.

## Resource and stream dictionary shapes

Each resource dictionary, including overridden ancestors, allows `/Font`,
`/XObject` and `/ProcSet`. Font and XObject maps use decoded resource names
as their keys. A map entry must have the corresponding font dictionary or
XObject stream shape. `/ProcSet` accepts a name array drawn from `/PDF`, `/Text`,
`/ImageB`, `/ImageC` and `/ImageI`.

Font dictionaries can carry `/Type /Font`, `/Subtype`, `/BaseFont` and named
`/Encoding`. XObject stream dictionaries can carry `/Type /XObject`, `/Subtype`,
`/Width`, `/Height`, `/BitsPerComponent` and named `/ColorSpace` along with the
stream keys below. Declared interactive or executable subtypes, including
`/Form`, `/PS` and `/Type3`, are excluded. The resource gate still must establish
the exact allowed font and image subtypes, their required keys and the meaning
of their values.

Content stream dictionaries allow `/Length`, `/Filter`, and `/DecodeParms`.
The layout reader checks `/Length` and the serialized filter shape.
`/DecodeParms` may be null or a dictionary with integer `/Predictor`, `/Colors`,
`/BitsPerComponent`, `/Columns` and `/EarlyChange` entries. The stream gate decides
which filters and decoder settings are supported.

The pass accounts for every serialized object, checking inline dictionaries
and arrays in their permitted roles. Detached non-stream objects may contain
only scalars, empty dictionaries or arrays of such values. Detached streams
must match the content or XObject dictionary shape and remain subject to the
later stream-accounting check. Unsupported keys fail in every role.
The page-tree gate checks the required child and parent links. Other indirect
values resolve through one generation-zero reference to a concrete object.
Content, resource and metadata references cannot form chains or cycles.
Each reference use is charged, and a shared target is visited once under its
assigned role. Reuse in a conflicting role fails. The pass caps visits at 32,768
under the existing layout and page-tree bounds.

## Remaining admission gates

Before rasterization, validate page geometry and enforce decoded stream budgets
and complete framing. Account for every stream and bind each page's contents,
fonts and images to its exact resources. Validate the allowed drawing operators
and bound cumulative work. These gates and independent renderer agreement must
apply to the same immutable snapshot of the reviewed source. Both processing modes
require their own isolation and renderer checks. The renderer gates govern display.
Signing and sharing require their separate recorded authorizations.

Preserve a previously signed original as its immutable source version. Ask the
sender to select a separate unsigned source. An output with a seal belongs to the
separate signed-export verification profile. The source check rejects its seal
structures. Verification and release of that artifact require the independent
export checks and the recorded authorization.

Malformed or unsupported source structures fail with
`invalid_pdf_source_structure`. Exhausted page-tree or structural visit budgets
fail with `pdf_source_structure_limit`. Error messages contain only the fixed
code. The module adds zero configuration settings and dependencies. The module
and tests use the repository's AGPL-3.0-or-later licence.
