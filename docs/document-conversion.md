# Document inspection and conversion

The worker module `apps/worker/src/documents/conversion.ts` exports two operations. Both receive
only the selected source bytes as a `Uint8Array`. The caller should keep those bytes stable while
inspecting and storing an upload. No filename, extension, or declared media type is used to
classify the source.

- `inspectDocument(bytes, signal?)` identifies a supported source and returns `{status: "supported",
  format, mediaType}`. T09 should use the returned type before sealing the same original bytes.
  Inspection validates container records, PDF object structure and the restrictions below. It
  invokes neither LibreOffice nor text extraction.
- `convertDocument(bytes, signal?)` repeats inspection inside a new sandbox and returns
  `{status: "text" | "scanned", format, pages, canonicalPdf}`. Pages are ordered
  `{page, text}` records, numbered from one, with the untouched UTF-8 Poppler text decoded to
  strings for T04's UTF-16 offsets. `scanned` means every page has blank extracted text,
  including an empty document with pages. No OCR runs. A mixed document keeps the blank pages.
  The canonical PDF is a separate buffer for Office sources and is undefined for PDF sources.
  For signed PDFs the original bytes remain the canonical source. This process reads PDF
  signature fields but performs no cryptographic verification.

Either operation can return a fixed status of `unsupported`, `invalid`, `unsafe` or
`limit_exceeded`. Unsupported covers formats outside the supported set. Invalid covers
structural, integrity or parser errors. Unsafe covers features excluded by the document policy.
Limit exceeded covers a source, container, page count or output beyond the document bounds.
Setup failures, sandbox failures, unsuccessful child exits outside documented parser rejections
and invalid sandbox replies throw a fixed `DocumentConversionError`. An already aborted signal
skips startup. Aborting an active operation stops its sandbox and rejects with the same fixed
error after cleanup. Callers should treat all denials and errors as closed. Keep parsing and
conversion on the worker. The T12 processor can pass its job's `AbortSignal` to
`convertDocument` and use the signal to identify cancellation when handling the fixed error.
Store pages and generated PDFs as separate encrypted derivatives and keep the immutable source
version as the anchor for page citations.

## Supported sources and limits

- PDF begins with a PDF header and ends at the PDF EOF record plus optional whitespace. A strict
  pikepdf/qpdf inspection checks the page tree and walks the current PDF object graph before
  any text extraction. Encrypted PDFs, actions, embedded and external files, XFA, rich media
  and other active content are declined. Basic and signed PDF forms can retain their source
  signature fields. Inspection is a file acceptance check. Text extraction and rendering can
  fail later when their parsers encounter malformed page content. During extraction, Poppler
  syntax errors and warnings return `invalid` when they are the only diagnostics and Poppler
  exits with status 0 or 1. Exit 2 (failure to open the text output), other runtime exits and
  unrecognized diagnostics throw the fixed `DocumentConversionError`.
- Transitional DOCX and PPTX are accepted as a conservative subset of the corresponding
  macro-free ZIP/XML formats. The package manifest, canonical main part, core relationship
  and main XML element must agree. The relationship MIME type must match a reserved relationship
  path. Every part and internal relationship must pass the allowlist,
  and the single-volume ZIP must have consistent local and central entry records, including
  any streaming data descriptors. ZIP64 and alternate Unicode path records are excluded.
  Entries must have distinct safe paths, expand to their declared lengths and pass CRC checks.
  Every Office XML part, including the manifest and relationships, must use UTF-8. A single
  leading UTF-8 BOM is optional, and an XML declaration may omit the encoding or name `UTF-8`
  with any letter case. Malformed XML declarations, other encodings, and bytes that disagree
  with the UTF-8 profile return `invalid`.
  Plain document text, slides and single-image PNG/JPEG resources are included. Images must
  pass format-specific framing checks and decode within a limit of 16,777,216 pixels per image.
  PNG dimensions must each be between 1 and 2,147,483,647. PNG compression and filter methods
  must be 0, and interlace must be 0 or 1. Grayscale accepts bit depths 1, 2, 4, 8 and 16 and
  grayscale with alpha accepts 8 and 16. Palettes are forbidden for both grayscale types.
  Indexed color requires a palette before image data, with at least one entry and at most
  2, 4, 16 or 256 entries at bit depths 1, 2, 4 or 8, respectively. Truecolor with or without
  alpha accepts 8 and 16 bits per sample and permits an optional palette of 1 to 256 entries.
  Spreadsheet files, legacy Office, ODF, RTF, HTML, templates, macros, embedded packages and
  objects, external relationships, hyperlinks, Word field instructions and unrecognized
  extension parts are outside the accepted profile. Common files using excluded features need a safe
  PDF export or a copy with those features removed. LibreOffice reads a freshly assembled
  package from validated bytes using the selected import filter, a private profile and disabled
  macro and active content settings. It exports a separate PDF, which undergoes the same PDF
  inspection before text extraction. The exercised LibreOffice Calc build aborted on a small
  XLSX fixture under the unchanged sandbox limits. Adding spreadsheet support requires a
  converter that passes the same isolation and resource checks.
- Source bytes and canonical PDF bytes are each capped at 8 MiB. ZIP input is capped at
  1,024 entries, 8 MiB expanded per entry and 24 MiB expanded overall. XML parts and PDF
  object graphs have additional depth and node bounds. The extracted document can contain
  up to 256 pages, 65,536 UTF-16 code units per page and 1,048,576 across all pages.
  Exceeding a limit rejects the document so a citation never points into truncated text.
  No operation returns HTML or a browser-ready preview.

Acceptance indicates that the source met the bounded upload policy for the supported subset.
Formal standards conformance and successful rendering require separate verification.

The [converter sandbox](converter-sandbox.md) supplies the process, time, scratch, filesystem
and network limits. The parser receives only the selected bytes and the operation name.
The reply is a four-byte big-endian JSON length, the UTF-8 JSON object, and the binary Office PDF
when present. The worker validates the frame and fields with Zod and drops partial or invalid
output. No content or parser diagnostics are logged by the worker.

## Setup and verification

Install the [sandbox prerequisites](converter-sandbox.md#runtime-prerequisites), including
distribution Python, Poppler and Bubblewrap. Add the distribution's pikepdf package and qpdf
library to the mounted Python and system library paths. Add distribution Pillow (`python3-pil`
on Debian) to inspect and convert Office packages containing supported images. Set
`OPENCHARTER_CONVERTER_LIBREOFFICE` to a trusted, patched local LibreOffice installation for
Office conversion. The sample blank setting supports inspection of all accepted formats and
PDF text extraction. Inspection uses Python independently of the Office setting.
Run the following under the unprivileged worker account, on the service's Linux isolation policy.

```sh
OPENCHARTER_CONVERTER_LIBREOFFICE=/opt/libreoffice \
OPENCHARTER_CONVERSION_INTEGRATION=1 \
pnpm test apps/worker/src/documents/conversion-integration.test.ts --maxWorkers=1
```

The fixtures are synthetic and exercise real PDF, DOCX and PPTX paths and denials, including XLSX.
Run the portable protocol tests with `pnpm test`. The separate sandbox integration command
covers the hard timeout, descendant cleanup, and enforced process and memory limits.

| Dependency | Exercised version | Licence |
| --- | --- | --- |
| Distribution Python | 3.13.5 | Python Software Foundation License |
| pikepdf | 9.5.2 | MPL-2.0 |
| qpdf shared library | 12.2.0 | Apache-2.0 |
| Pillow (Office image validation) | 11.1.0 (Debian 11.1.0-5+deb13u4) | MIT-CMU (PIL licence) |
| Poppler utilities | 25.03.0 | GPL, with file-level variants in distribution notices |
| LibreOffice headless | 26.8.0.0.alpha0 local smoke build | MPL-2.0, with notices for bundled components |
| Zod (existing workspace pin) | 4.6.7 | MIT |

Install system dependencies from maintained, patched distributions and keep their notices if
shipping them in a deployment image. Ship `conversion.py` beside the worker's sandbox module.
