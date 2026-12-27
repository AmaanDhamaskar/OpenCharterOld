# Independent PDFBox seal coverage

[M4-T62](tasks/M4/M4-T62-pdfbox-coverage.md) qualifies a keyless second reader for the
single-revision export profile in [ADR 0028](decisions/0028-signing-pdf-tools.md) and the
[PDF signing contract](signing-pdf.md#verify-a-downloaded-pdf-independently). The dedicated
PDFBox CI job runs the [checksum-pinned T57 install](signing-pdfbox.md) and identity smoke
before exercising seal coverage on synthetic PDFs.

## Reader agreement

Apply the [document and mode limits](signing-pdf.md#isolation-and-bounds) before
obtaining the required T40 coverage facts for an immutable snapshot. Pass those facts and
the same PDF bytes to `check_coverage` in `scripts/signing/pdfbox_coverage.py`, with mode
`candidate` for a blank reservation or `filled` for an issued-layout check. The separate
child caps a PDF at 24 MiB and receives one binary request on stdin. The request contains
the candidate or filled flag, exact file length, catalog, field and signature object
numbers, signature and reservation spans, range integers, three binary SHA-256 values and
the PDF. The header uses the `OPC1` format in `encode_request`. The child accepts one
complete frame through EOF with no input in arguments, environment variables or files.

PDFBox parses with `PDFParser.parse(false)` and resolves the catalog and AcroForm
without form fixups. It requires a single classic trailer with no encryption or linked
revision, generation-zero object identities, one terminal signature field and its
detached CAdES signature dictionary. The parser checks that the measured signature
dictionary and serialized string at the expected spans are the same COS objects that
PDFBox returns for that field. Warnings and errors during lazy resolution also cause
failure. The reader checks the four direct, nonnegative integers before calling
`PDSignature.getByteRange()`. The integers must describe the entire file except the
exact 32 KiB decoded reservation and its delimiters. It compares
`PDSignature.getContents()` to the bytes decoded from the uppercase hex token and
checks whether those bytes are all zero. It measures the covered, serialized token
and whole-file digests independently from the input buffer.

[T40](signing-pdf-coverage.md) remains a mandatory serialized-layout gate. It proves
the complete canonical xref and stream layout, canonical spellings of the selected
keys and range integers, absence of duplicate keys and objects, serialization
boundaries for every indexed object, and absence of extra hidden forms, widgets or
signature structures. The checks work together before any integrity decision.
A filled reservation must independently pass T40's canonical token check with
validated DER, exact zero padding and the authenticated issuance digest. Continue
with detached CMS verification over the covered bytes, certificate and receipt
binding, and separate trust evaluation.

## Repeat qualification

On Linux glibc with the [T57 prerequisites](signing-pdfbox.md#repeat-the-qualification),
run the same synthetic checks as the Ubuntu 24.04 x86-64 PDFBox job.

```bash
python3 -I scripts/signing/test-pdfbox-coverage.py
python3 -I scripts/signing/test-pdfbox-runtime.py
```

Use the existing `--javac` and `--work-parent` options to select the trusted host
compiler and existing scratch parent. The synthetic harness tests candidate and
filled reservations, changed references, extra fields, malformed ranges, incorrect
facts and token positions, parser warnings, extra revisions, trailing data and
malformed binary input. Each reader invocation has a 15-second wall-clock limit,
a bounded JVM heap, an allowlisted environment and private disposable scratch.
The caller discards both JVM output streams and interprets only the process exit
status. Qualification emits fixed success or failure diagnostics, with scratch
removed after success, errors or interruption.

No deployment settings or dependencies are added. PDFBox, PDFBox IO, FontBox
and Commons Logging use Apache-2.0. Eclipse Temurin ships separately under
GPL-2.0-only with the applicable Classpath and Assembly exceptions. Preserve the
[upstream notices](signing-pdfbox.md#licences-and-notices). T63 uses the same
harness for the exact T54 and T58 output. Native arm64 and the production
read-only, network-denied sandbox remain deployment qualification work.
