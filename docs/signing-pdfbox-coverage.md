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

## Check the exact writer output

[M4-T63](tasks/M4/M4-T63-pdfbox-writer-agreement.md) uses the checked
[T53 Node writer](signing-writer.md) to author a standard one-page and a sealed
three-page fixture. Each contains a drawn RGB image and an indexed stream with a
decoy signature marker and a full blank token. T54 freezes each candidate. T58
fills a separate copy with an uppercase T19 token from a synthetic DER sequence.
The embedder preserves the original candidate and every covered byte in the
completed copy.

T40 reopens each returned Blob directly and measures its full coverage facts.
The fixture checks these facts against the originating operation. The Node
child sends the unmodified PDF bytes and T40 facts over a bounded private pipe
to the harness. T62 receives those same PDF bytes and facts through its
existing private input frame. Both readers must agree on each blank and filled
file. The controls reject incorrect measured facts, stale candidate facts and
changed covered bytes at the PDFBox comparison. T58 also rejects a changed
candidate against its frozen evidence. The T40 gate rejects lowercase token
spelling, an appended revision, a second indexed signature dictionary and
truncation. The combined gate returns only a boolean for layout agreement.
CMS integrity, signer identity and certificate trust require separate evidence.

## Repeat qualification

The PDFBox job runs on Ubuntu 24.04 x86-64. On Linux glibc with
[the pinned runtime prerequisites](signing-pdfbox.md#repeat-the-qualification),
Node 24.23.0 and pnpm 12.25.1, run these commands from the repository root.

```bash
pnpm --filter @opencharter/signing install --frozen-lockfile
python3 -I scripts/signing/test-pdfbox-coverage.py
python3 -I scripts/signing/test-pdfbox-runtime.py
```

Use the existing `--javac` and `--work-parent` options to select the trusted host
compiler and an existing scratch parent outside the repository. The job builds
and verifies one disposable PDFBox runtime for both its handwritten coverage
controls and the exact writer comparisons. The Node fixture has a 20-second
wall-clock cap, a bounded V8 heap and a 2 MiB private response limit. Each
reader invocation has a 15-second wall-clock cap and a bounded JVM heap.
The children have allowlisted environments and private disposable scratch.
All authoring and reader input stays in memory and private pipes. The harness
discards child diagnostics, emits fixed control results, and removes scratch
after success, failure or interruption. The job uploads no input artifacts.

The harness uses AGPL-3.0-or-later and adds no dependencies or deployment
settings. The existing Node writer is MIT. Preserve its
[licence and notices](signing-writer.md#dependency-and-notices). PDFBox,
PDFBox IO, FontBox and Commons Logging use Apache-2.0. Eclipse Temurin ships
separately under GPL-2.0-only with the applicable Classpath and Assembly
exceptions. Preserve the [upstream notices](signing-pdfbox.md#licences-and-notices).

Before deployment, qualify the exact output with real detached CMS and its
authorized receipt, pinned certificate and trust policy. Qualify native arm64,
the packaged browser writer and the production read-only, network-denied,
keyless verification sandbox under its resource limits.
