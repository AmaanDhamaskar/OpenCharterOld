# Standard PDF inspector release qualification

[ADR 0075](decisions/0075-pdf-inspector-release-path.md) proposes direct
inspection with **qpdf 12.4.4** for standard signing and secure send. The
T61 admission, T94/T99 private frame, T75 independent agreement and T114
renderer evidence remain mandatory. The current T73/T74 toolchain is for
private synthetic fixtures only. Native layout and page agreement qualification runs on fixed
synthetic fixtures. Release and activation remain disabled.

## Pillow remediation and provenance

The 2026-12-28 [hosted T82 record check](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52209705456/job/161450509080)
reported stable Pillow **13.0.0**, GHSA-rr9w-vmjp-9cg9/CVE-2026-137940 with
13.0.0 as the last affected version and no published fixed version, and
matching PyPI filename, size, URL and SHA-256 for both native locks.
Debian reported trixie `11.1.0-5+deb13u4` and trixie-security
`11.1.0-5+deb13u3` as vulnerable. Canonical reported no fixed package.
The [first PR record check](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52238590175/job/161542603332)
confirmed the advisory, distribution statuses and both wheel identities.
Its final upstream release lookup was unavailable. The upstream release
API checked separately still identifies 13.0.0 as the latest stable release.

The same-head record check for PR #514 and its December 28 rerun were the
latest hosted checks when this plan was updated. The PR reports that the
same-head check still found Pillow 13.0.0 affected, confirmed both wheel
identities and found no published fixed version. That job could not reach
Canonical's OSV record. The hosted advisory step is best effort and can
succeed with an unavailable source.
[Same-head record check](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52238925205/job/161543667225) ·
[December 28 rerun](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52238925205/job/161550085782) ·
[PR #514](https://github.com/AmaanDhamaskar/OpenCharterOld/pull/514)

A separate check of Canonical's official OSV record confirmed that its
Pillow entries have no fixed package version.
[Canonical OSV record](https://raw.githubusercontent.com/canonical/ubuntu-security-notices/main/osv/cve/2026/UBUNTU-CVE-2026-137940.json)

The public check runs on x86-64 and covers the metadata for both architectures.
The [native inspector run](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52209705456)
passed on both architectures, including denial of release staging with the
locked wheels. The metadata check is advisory and cannot grant staging approval.

[Pillow latest release](https://api.github.com/repos/python-pillow/Pillow/releases/latest) ·
[Reviewed advisory JSON](https://raw.githubusercontent.com/github/advisory-database/main/advisories/github-reviewed/2026/12/GHSA-rr9w-vmjp-9cg9/GHSA-rr9w-vmjp-9cg9.json) ·
[PyPI 13.0.0 files](https://pypi.org/pypi/pillow/13.0.0/json) ·
[Debian CVE record](https://security-tracker.debian.org/tracker/CVE-2026-137940) ·
[T82 check implementation](../scripts/signing/pdf_inspector_release_records.py)

The affected wheels use the standard `cp314-cp314` ABI with the common
`manylinux_2_28` glibc baseline. The target interpreter is CPython 3.14.11.
These are the exact synthetic pins and mandatory release denial inputs.

| Native target | Pillow 13.0.0 wheel | SHA-256 |
| --- | --- | --- |
| x86-64 | `pillow-13.0.0-cp314-cp314-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl` | `e91c2b1cbeae768c98752e67e717e283d68dae45717b41f2d91eaee648e37b7d` |
| arm64 | `pillow-13.0.0-cp314-cp314-manylinux_2_27_aarch64.manylinux_2_28_aarch64.whl` | `5933fcea5a5ba64c686f55c886a115cbfd92f2900460784a1e79909fdbafd7b6` |

If support changes, a separate upgrade would need explicit upstream or
distribution remediation tied to both exact native binaries, including their
source revisions and patches, artifact digests or signed provenance, standard
CPython ABI, minimum glibc and complete loaded library sets. A free-threaded,
musl or distribution package for a different interpreter needs a separate
runtime lock and qualification. Re-run both native lanes, verify installed
origins and bundled inventories, and deny the previous affected builds.
[Wheel lock](../scripts/signing/pdf_inspector_pins.py) ·
[T82 deployment decision](decisions/0055-signing-inspector-dependency-update.md)

## Native inputs and licences

Use the T74 `libqpdf.so.30.4.4` and `libqpdf.so.30` link from the native
upstream ZIP/AppImage pairing, with headers from the matching qpdf 12.4.4
release source. Link the AGPL-3.0-or-later adapter against the public C++17
interface, and qualify the exact compiler, C++ runtime, symbols and loaded
objects on each native target. Pin the adapter build, its signed distribution
inputs and final binary or image digests during implementation. Require the
actual SONAME, runtime version and mapping to agree with these artifacts.
The pikepdf wheel's private qpdf library belongs to the synthetic runtime.

| Upstream v12.4.4 artifact | SHA-256 |
| --- | --- |
| `qpdf-12.4.4.tar.gz` | `a01a144904e591f075ffb9e9e559efb52996279badd88ac46d662d3bbc5e36ef` |
| `qpdf-12.4.4.sha256` | `96e75ecd6fbba83727de87a19138163a5247d3f9ad83d13f6003644890278e52` |
| `qpdf-12.4.4.sha256.sigstore` | `23fcfccccfe8cca234233bb34ca19d22a1c082a11c910fcf927bb137279b4855` |
| `qpdf-12.4.4-bin-linux-x86_64.zip` | `97a6a97d983827e9e89694b02936c41bd832af0646a7dd0058825cb4f6da4f04` |
| `qpdf-12.4.4-bin-linux-aarch64.zip` | `4c727247c38776f1ba154322542e6c5f6b083a3dbfcbf61863d7fd3b570e328c` |
| `qpdf-12.4.4-x86_64.AppImage` | `5f86501504079ce9dd3b63bbb8ad95a24a51e6b4bbb5760a98accd32811d3ab3` |
| `qpdf-12.4.4-aarch64.AppImage` | `bd7a2db661f3c5f03b9eb2828bdfd44cfbb885ca87cc642d1091eb33c2ee8b12` |

The upstream latest stable release record identifies v12.4.4 and publishes
these digests. Verify the source tarball's GPG signature and the checksum
manifest's Sigstore bundle when qualifying release inputs. The release
notes identify `ejb@ql.org` as signer. Upstream documents its GitHub OAuth
issuer and the release GPG key fingerprint.
The T74 lock also verifies ZIP members against the pinned companion AppImage
and matches the bundled libraries' ELF build IDs against native packages in
the signed Ubuntu Jammy 20261220T230000Z snapshot.
[Release artifact records](https://api.github.com/repos/qpdf/qpdf/releases/tags/v12.4.4) ·
[Release files and signatures](https://github.com/qpdf/qpdf/releases/tag/v12.4.4) ·
[Upstream signature verification](https://github.com/qpdf/qpdf/blob/v12.4.4/README.md#verifying-distributions) ·
[Upstream C++ requirements and linkage](https://github.com/qpdf/qpdf/blob/v12.4.4/README.md#prerequisites) ·
[T74 input and package lock](../scripts/signing/pdf_renderer_inputs.py) ·
[Native library and source package inventory](signing-renderer-runtime.md#qpdf-native-bundle)

Retain qpdf's Apache-2.0 licence, NOTICE and bundled attributions. The signed
Jammy package inventory maps libffi, GnuTLS, Nettle/Hogweed, libidn2,
libjpeg-turbo, p11-kit, libtasn1 and libunistring to exact source revisions and
per-file terms. Obtain those sources and patches, retain copyright and licence
texts, and meet the applicable LGPL corresponding-source, replacement and
debugging/reverse-engineering conditions. Verify the actual native closure,
including base glibc, zlib, libgcc and libstdc++ and the applicable GCC Runtime
Library Exception. Treat an unmatched component, source, licence or unsupported
build as a release denial.

Build the candidate renderer from the signed T74 Debian trixie snapshot and
the pinned native base. Preserve Poppler `25.03.0-5+deb13u4`, Fontconfig
`2.15.0-2.3`, URW `20200910-8` and poppler-data `0.4.12-1` as the T114
comparison baseline. Check current security support for every package at
qualification. Preserve the Poppler utility's GPL terms, corresponding source
and build material, Fontconfig and mapping data notices and URW's font
embedding exception. If newer inputs are needed, bind the complete signed
builds and rerun the T74 and T114 evidence for those builds.
[Renderer input provenance](signing-renderer-runtime.md#inputs-and-notices) ·
[T114 licence and distribution review](signing-renderer-facts.md#licences-and-distribution)

Keep the T73 Python, pikepdf, Pillow, lxml and packaging wheelhouse and T74
synthetic images out of release build contexts, intermediate distributed
layers, caches and artifacts. The candidate uses none of those third-party
Python wheels. A standard-library renderer supervisor, if retained, still
needs independently pinned interpreter and system library provenance. Require
a complete positive manifest for each image and for all loaded components.
Deny Pillow/PIL, the affected artifact digests and the synthetic stages and
dependencies in both release images. Apply this to every layer and the final
filesystem. Preserve T82's existing negative preflight independently.

## Native C++ API and layout qualification

[T138](tasks/M4/M4-T138-qpdf-native-probe.md) qualifies direct public API
linkage in both existing native inspector jobs. Run the same check outside
the repository scratch tree on an unprivileged Ubuntu 24.04 glibc runner with
the pinned T73 CPython, GCC 13, Docker, curl/libcurl 8.4 or newer, binutils,
unzip and dpkg-deb. Install the frozen signing dependencies and use the
pinned Node 24.23.0 executable for synthetic T61 admission and T94 encoding.
Select `x86_64` or `aarch64` for the actual host.

~~~sh
pnpm --filter @opencharter/signing install --frozen-lockfile
env -i PATH=/usr/bin:/bin PDF_QPDF_FIXTURE_NODE=/absolute/path/to/node \
  /absolute/path/to/python3.14 -IBS scripts/signing/pdf_qpdf_native_qualification.py \
  --work-parent /tmp --expected-architecture x86_64
~~~

The 19,774,164-byte v12.4.4 release tarball supplies the C++ headers. The
pinned T74 native ZIPs are 4,050,369 bytes for x86-64 and 3,881,532 bytes for
arm64. The companion AppImages are 9,988,600 and 9,701,896 bytes respectively.
Staging checks the official release record and the artifact sizes and digests
above, verifies the ZIP inventory and AppImage member equality, and matches
the nine bundled native libraries to the signed-snapshot Ubuntu package ELF
build IDs used in T74. The unpacker runs in the T74 architecture-specific,
digest-checked Debian trixie-slim base. The extraction tools are dash (BSD
terms), GNU tar and GNU Coreutils (GPL-3.0-or-later), with file-level terms
in the base's Debian package notices. The offline, read-only container
receives the verified AppImage as its sole host mount and extracts into a
private 64 MiB tmpfs limited to 4,096 inodes. The supervisor accepts a bounded
export of the fixed ZIP comparison members and notice files. It validates
member types, sizes, archive termination and the SONAME link before running
the T74 comparisons. The control and the unpacker read the kernel's mount
table and require read-only effective mounts for the root and AppImage and a
writable tmpfs with noexec, nosuid and nodev. The synthetic control also
checks scratch writes, host path isolation and write denials.

The build checks the target, compiler version and
compiler-selected C++ runtime. It records the compiler and library SHA-256
identities and installed system package versions. It verifies the ELF
architecture, the `libqpdf.so.30` SONAME, the complete dependency closure, the
resolved source headers, and the header and loaded qpdf versions.

The qualification filesystem contains the probe executable and that verified
library closure. Docker runs it without credentials or networking, as UID
and GID 65532, on a read-only root with the default seccomp profile, dropped
capabilities and bounded process, CPU, memory, output and wall time. The
supervisor checks loaded object paths before PDF work and compares private
diagnostics to fixed strings. It starts the container independently, matches
the daemon's wait result against its inspected terminal state and reads the
bounded local output into task-private scratch. The Docker host client has a
separate bounded virtual address space for the Go runtime's reservations.
The container and its local output are removed together.

Each sandbox uses a unique image tag, an ownership label and fixed container
names scoped to the run. The supervisor defers catchable runner signals
during bounded resource creation and cleanup. A failed client import or
create requires a matching terminal daemon event before absence can verify
cleanup. The supervisor attempts removal of the owned resources within the
deadline and reports a fixed failure if the event or absence remains
unconfirmed. CI covers interrupted import, delayed publication after client
failure, missing terminal evidence, operational removal failures and invalid
mounts and exports.
The C++ probe constructs one small PDF in memory and checks classic xref
offsets, an exact real string, byte names, page order, raw and Flate pipeline
status and bytes, and parser callback bounds. A wrong-type access checks the
private warning counter and suppression. The same fixture with a zero
`startxref` checks recovery refusal. CI also rejects a version or offset
mismatch, loading the same qpdf from an alternate directory, and a missing
qpdf library. The existing T82 staging refusal and Python and renderer
qualification run independently in both lanes.

The native probe uses qpdf's Apache-2.0 licence and notice inventory and the
nine [T74 bundled library terms](signing-renderer-runtime.md#qpdf-native-bundle).
Its system closure uses the runner's glibc and loader (LGPL-2.1-or-later),
zlib (Zlib licence), GMP (LGPL-3.0-or-later or GPL-2.0-or-later), and
libstdc++ and libgcc (GPL-3.0 with the GCC Runtime Library Exception). The package notices govern file-specific terms and the
check records the exact system package versions and runtime object digests.
GCC is the synthetic build tool. Before any release, qualify the separately
pinned toolchain and runtime closure, verify the upstream source tarball GPG
signature and checksum manifest Sigstore bundle, match all binaries to their
corresponding sources and patches, and satisfy all notice, source,
redistribution and applicable LGPL replacement obligations. The probe
produces evidence on fixed synthetic inputs. Deployment requires the
complete frame and renderer agreement and the release and sandbox checks
below.

### Native layout comparison

[T146](tasks/M4/M4-T146-signing-qpdf-native-layout.md) compiles the private
AGPL-3.0-or-later C++17 adapter against the same qualified qpdf headers and
runtime in both native lanes. The probe verifies the loaded library version
and mappings before feeding the adapter synthetic bytes and facts generated
by the T99 frame reader and T139 preflight. There is no change to the
dependency or licence inventory, setup command or staging rules.

The adapter checks the trusted slot ordinal, document count and remaining
source budget. It verifies the header, classic xref marker and footer, exact
object identity and bounds, physical ranges and declared stream extents before
open. It consumes the full source header line endings, including CRLF after
the optional binary comment. For each stream, a bounded scan of the
serialized dictionary checks the direct length and finds the stream
delimiter at the end of the dictionary. The declared length and exact
payload start must agree with the expected span. It compares the complete
native xref, closed trailer, root and optional
references with preflight. An optional ID requires a direct array of two
direct strings. T146 checks their shape before T158 compares the exact bytes
and metadata values.

The adapter retains its immutable source, private logger and original qpdf
tree together. It resolves each declared object once at the top level without
traversing references. A native null requires a matching in-use xref entry and
proof of the literal value in its serialized object range. The adapter checks
for private diagnostic output and retained warnings after open and lazy access
and checks cancellation throughout. The native sandbox bounds synchronous
parser work. The qpdf 12.4.4 open-time warning cap would populate the page cache
during open, so the adapter checks the warning status without enabling that
cap. This keeps page helpers out of the layout stage.

The synthetic tests cover sequential and non-physical object order, optional
trailer entries, detached nulls and other top-level kinds, stream and
dictionary disagreement, mismatched scope and offsets, missing and extra
objects, native generation and free-entry disagreement, root and trailer
mismatches, open-time and lazy warnings, cancellation and source limits. The
separate T138 drift, isolation and cleanup controls and T82 staging denials
still run in both lanes.

The T158 qualification below covers the original native values. T164 binds
layout and value expectations to the exact source in the slot's T94 frame.
The authenticated service handoff, bounded tree and resource traversal,
geometry, raw and decoded stream agreement, content syntax and warning
equivalence, and the T114 renderer checks still need qualification.

### Serialized value projection

[T149](tasks/M4/M4-T149-signing-qpdf-preflight-values.md) retains the exact
decoded bytes of literal and hex strings in the T139 scan, including both
trailer IDs and detached strings. Literal decoding preserves interior
parentheses and binary octets, translates unescaped CR or CRLF to LF,
discards escaped line endings, and takes the low byte of each one- to
three-digit octal escape. The existing escape grammar still applies. Hex
decoding ignores PDF whitespace and pads an odd final nibble on the right
with zero. The preflight distinguishes the two string encodings.

A private standard-library writer projects the same validated result for
one ordered slot. The original source remains with its T99 frame. All
integers below are unsigned and big-endian. Offsets are zero-based source
byte indexes. A PDF identity is a u32 with the object number in the high
16 bits and generation in the low 16 bits. This profile allows generation
zero for in-use objects and references.

| Record | Encoding in order |
| --- | --- |
| Header, 71 bytes | Eight-byte magic `OCPDFPV\0`, u16 version 1, u16 reserved 0, u32 total projection length including the header, u16 slot ordinal, u16 document count, u32 source length, 32 raw source digest bytes from T99, u8 ASCII PDF minor version, u32 each for body start, xref start and footer start, u16 in-use object count. The footer offset points to the CR or LF immediately preceding `startxref`. |
| Trailer | One complete dictionary value. `/Size`, `/Root`, optional `/Info` and optional `/ID` supply the trailer layout facts. |
| Objects | Exactly the header's count, in object number order. Each record contains a u32 identity, u32 object header offset, and u8 stream flag (0 or 1). For a stream, a u32 payload start and u32 raw payload length follow the flag, even for zero-length payloads. One complete value follows, using a dictionary value for a stream's serialized dictionary. The flag and value tag together specify the top-level object kind. |

Each value starts with one u8 tag.

| Tag | Value and following bytes |
| --- | --- |
| 0, 1, 2 | Null, false, true. No following bytes. |
| 3, 4 | Integer or real token. A u32 length and the original ASCII token, including signs, leading zeroes and decimal point. |
| 5 | Name. A u32 length and the decoded name octets after the leading slash. Escaped octets are preserved as bytes. |
| 6, 7 | Literal or hex string. A u32 length and the decoded string octets. |
| 8 | Reference. A u32 identity. |
| 9 | Array. A u32 count followed by that many values in source order. |
| 10 | Dictionary. A u32 count followed by that many entries in source order. Each entry is a u32 decoded key length, raw key octets without the slash, and one complete value. Explicit null entries are included. |

The writer measures the full record and its recursive work before
allocating the output buffer. Version 1 caps the projection at 9 MiB
per slot, with a source limit of 8 MiB, up to 16,383 objects and 2,048
stream spans, 100,000 value and key visits per pass, depth 32, and 4,096
entries per container. The existing 64-byte numeric, 1,024-byte decoded
name and 65,538-byte serialized string token bounds apply. Each output
value or key adds at most five framing bytes and the octets come from the
bounded source. The final value ends exactly at the header's total length.
The format has no padding, terminator record or trailing bytes. Failure
returns the fixed inspector failure without emitting any evidence or
diagnostics.

The site-free qualification checks exact projection bytes for a T61→T94
synthetic frame, then exercises different string bytes, nested values,
object order and the preflight and projection limits. The pikepdf comparison
still runs independently. The writer is AGPL-3.0-or-later, uses the pinned
standard-library interpreter and adds no runtime settings or dependencies.

### Native projection reader

[T157](tasks/M4/M4-T157-signing-qpdf-projection.md) reads each version 1
projection in memory with the original source from the isolated job.
The reader checks the header against the trusted ordinal, document count,
source length and SHA-256 digest. It applies the lower of each format
limit and the job's remaining budget for source bytes, projection bytes,
object count, stream count, raw stream bytes and value work. It checks
the complete record, including the closed trailer, exact generation-zero
identities, spans, references, scalar grammar, and duplicate decoded
keys. It charges container entries before allocating and checks
cancellation during decoding and hashing. It uses the qualified qpdf
provider to verify the digest of the original source.

The reader derives all T146 layout expectations from the projection.
Only a fully decoded and source-bound projection reaches T146. The
isolated adapter keeps the complete, ordered trailer and object values,
including explicit nulls, binary keys, exact numeric tokens and both ID
strings, with the immutable source and original native tree. Failures
return a single data-free result. Native x86-64 and arm64 qualification
runs the actual T149 writer's synthetic projections through the reader and
the T146 checks, including detached values, reordered objects, empty
streams, CRLF headers with and without a binary comment, and rejection of
an expected stream span starting at marker text inside a synthetic payload.
The C++17 reader is AGPL-3.0-or-later and
uses the existing qpdf build and licence inventory. It adds no dependency,
configuration setting or command line.

The authenticated descriptor handoff must still bind each reviewed slot,
its immutable source, and the expected projection across the isolated
process boundary. Synthetic qualification retains the T82 staging denial.

### Native value agreement

[T158](tasks/M4/M4-T158-signing-qpdf-values.md) compares the full T157
projection against the original T146 parser on the same immutable slot.
After layout agreement it compares the trailer and each declared object in
object number order. An indirect object boundary and a reference each require
the exact object number and generation on the original parser. The comparison
stops at reference handles and checks their targets in the bounded layout
table. A reference to a literal null fails. Each object's value is visited
through its own record, so shared edges and cycles consume work for the
reference occurrence alone. Stream objects contribute their original direct
dictionaries at this stage.

The comparison uses the pinned API representations and T149 evidence below.

| Native representation | Independent evidence and comparison |
| --- | --- |
| Integers as signed 64-bit values | Compare with a checked base-10 conversion of the complete T149 token. Signs and leading zeroes may denote the same integer. Overflow, underflow and type coercion fail. |
| Reals as decimal strings | The pinned parser's `getRealValue()` retains the token spelling. Require the exact T149 token, including its sign, decimal point and every digit. |
| Literal and hex strings as byte strings | T149 checks the serialized form and independently decodes it. Compare `getStringValue()` byte for byte, including NULs, high octets and each of the two ordered trailer IDs. |
| Names as decoded strings with a leading slash | Compare the leading slash and every projected name or key octet. Compare the complete dictionary key set with `getDictAsMap()`, including explicit null keys, independent of dictionary order. |
| In-range sparse array entries as direct nulls | Compare the array length, each serialized index and direct versus indirect form. The T149 null tag at that exact index supplies explicit-null evidence. At dictionary positions the key must exist in the full map. At indirect object boundaries T146 also proves the literal null at the exact source offset. |

The adapter charges a separate value and key budget at the lower of 100,000
visits and the remaining job budget. It checks the depth-32 and 4,096-entry
bounds before traversal. The complete dictionary snapshot uses the
preflight-bounded source and the existing native sandbox memory limit. The
comparison checks cancellation, retained warnings and both private discard
sinks throughout. The original source and sinks remain alive through qpdf
destruction, including on late failure. Every failed check returns the same
data-free result.

Both native qualification lanes use actual T149 projections and exact T146
opens on synthetic fixtures. Controls include binary strings and names,
integer endpoints, precise reals, detached and sparse nulls, stream
dictionaries, shared and cyclic references, a refused reference to a literal
null, altered trailer IDs and nested values, and a final-object disagreement. The C++17 comparison is
AGPL-3.0-or-later and uses the existing configuration, command and dependency
licence inventory. Authenticated descriptor handoff, page and resource
agreement, raw and decoded stream checks, content syntax, renderer evidence
and release qualification still apply.

### Native admitted frame binding

[T164](tasks/M4/M4-T164-signing-qpdf-frame.md) reads one complete version 1
[T94 frame](signing-inspector-handoff.md#version-1) in private memory. The
job supplies the expected ordinal, document count, source length, SHA-256
digest and remaining T99 and T157 budgets. The reader verifies the canonical
header, exact section boundaries, complete ordered identities, byte names,
roles, references, page geometry and all measurable T99 limits. It debits
document and set balances with checked subtraction. Repeated contents and
resource aliases are charged for each occurrence. The two name namespaces
stay separate and shadowed image streams stay in the stream table.

The adapter decodes the full T157 projection and checks root, ordered
objects and the identity and raw length of every stream against the frame
before opening qpdf. It hashes an owned copy of the exact source section
against the trusted digest that both inputs claim. The same bytes move to the
T146 parser and stay owned with the original tree, T158 values and frame
facts. Successful opens expose the remaining frame and projection budgets to
the private caller. A mismatch, exhaustion or cancellation returns the
existing data-free failure. Discard partial set results on failure and
release each slot before opening the next.

Both native lanes generate the two T61 to T94 synthetic slots with pinned
Node, use the pinned site-free Python interpreter for T99, T139 and T149,
and run the C++17 binding controls in the existing T138 sandbox. The controls
check exact parity with T99 across every decoded field and all frame budget
balances, including binary names, inherited aliases, repeated contents and
an unmapped image. They also check corrupt records, source changes, crossed
slots and projection claims, missing and trailing data, budget shortfalls
and cancellation. The separate T75 baseline and the T82 staging denials
continue to run on both architectures.

The frame remains a collection of expected facts. Native page, resource,
raw and decoded stream and content interpretation, T114 renderer evidence,
authenticated service handoff and release qualification remain required.
The binding is AGPL-3.0-or-later and uses the existing qpdf build and licence
inventory. `PDF_QPDF_FIXTURE_NODE` selects the pinned fixture generator
solely for qualification.

## Agreement on the exact input

The trusted isolated job owns the authenticated reviewed slot, document
version, immutable T61 snapshot, ordinal, document count and budgets. Bind
T94/T99 and every subsequent stage to that same slot and same bytes on private
descriptors. The source digest is a comparison inside the authenticated
handoff. An untrusted request cannot supply or select the expected facts,
renderer profile, input path, command or evidence. Read one frame at a time
and release its memory before requesting the next.
[T61 admission](signing-source-admission.md) ·
[T94/T99 version 1 and limits](signing-inspector-handoff.md)

| Step | Independent evidence and required decision |
| --- | --- |
| 1. T61 admission | Keep admission of the complete ordered source set, including the T29 identity and size projection, static structures, geometry, resource, decoded stream and drawing limits. Retain only complete success on the same immutable snapshots. T94's bounded replay uses those snapshots and the original slot order. |
| 2. T94/T99 frame | Preserve exact header, version, reserved field, lengths, source digest, root, ordered object IDs, byte-name table, stream roles and facts, page and resource records. Bound sections and counts before allocating, enforce canonical encodings, every reference, enum, length and geometry constraint, exact EOF, and trusted ordinal and count. Reject duplicate or unused names, incomplete records and trailing bytes. Debit independent remaining set budgets. |
| 3. Serialized T75 preflight | Independently scan the same bytes with bounded values, nesting, token, work and object counts. Require the single classic xref and closed trailer profile, exact `startxref`, in-use offsets, object headers, spans and stream payload extents and exact end of file. Check `/Size`, `/Root`, the allowed `/Info` and `/ID` forms and all declared references. Reject extra revisions, xref or object streams, hybrid and linearized layouts, encryption, duplicate decoded keys and unresolved or conflicting references before native parsing. Identify serialized null values and direct versus indirect forms before APIs can collapse them. |
| 4. Native open and xref | Set `setAttemptRecovery(false)`, `setIgnoreXRefStreams(true)`, `setSuppressWarnings(true)` and a private logger before `processMemoryFile`. Hold the immutable bytes for the lifetime of the parser. Use `getXRefTable()` and `QPDFXRefEntry::getType()`/`getOffset()` to compare every in-use generation-zero entry with the exact scanned offset and the frame's object set. Permit only the expected free sentinel if reported. Require type 1, exact identity and no extra or missing entry. Check encryption and linearization state, trailer and root, then resolve every object with `getObject()`. Compare every original value and the full trailer to the bounded projection, including exact reference identities, stream dictionaries, direct forms and explicit null positions. Missing objects, references that lose their identity and references resolving to null fail. The subsequent page and resource checks enforce the allowed roles. |
| 5. Page tree and precision | T165 walks the original native catalog and bounded tree in Kids order. It checks page roles, exact keys, links, counts, reachability and each declared box and rotation, including overrides. It computes checked millionths from native integers and the T158-proven real strings. It compares every ordered T164 page identity, effective MediaBox, CropBox fallback, visible intersection, normalized rotation and upright 144-DPI dimensions. It retains the original node and attribute handles for resource and content inspection. |
| 6. Resources and aliases | Inspect every native declaration, including overridden dictionaries and unused bindings. Inherit the nearest complete resource dictionary. Use `getDictAsMap()` after bounding it to retain explicit null entries. Compare decoded name octets as unsigned bytes through the canonical byte-string keys and `getName()`. Strip the leading slash and preserve escaped octets without Unicode conversion. Check all font IDs or the inline sentinel, base font and encoding, ProcSet values, typed image mappings and raw image properties. Cache validated shared definitions by object identity and role. Charge every reference, aliases per distinct resource dictionary, each effective page binding and every mapped image's pixels, including reuse. |
| 7. Contents and streams | Resolve the original `/Contents` shape and ordered occurrence list, including repeats and empty forms. Check native `getPageContents()` against that order and the frame. Compare every unique classified stream, including shadowed images, to its frame identity, role, lengths, image dimensions and full decoded SHA-256. Verify its native raw payload against the serialized byte span. Charge every occurrence separately to page content and operator budgets. |
| 8. Syntax and warnings | After the static graph, stream framing and repeated-work bounds pass, parse the original ordered page contents through the native `parseContents()` API, with bounded callback work. Check syntax and collect warning status after open, lazy object access, decoding, page enumeration and content parsing. Reject every warning, error, normalization that changes facts or recovery. Prove coverage against the existing pikepdf syntax check and `qpdf --suppress-recovery --check` in differential tests. |

T139 shares the serialized checks in step 3 with the existing pikepdf
agreement path. The private preflight consumes the T99 channel once, enforces
the trusted slot and remaining budgets, and holds the layout evidence with
the immutable frame for native inspection or disposal. The synthetic
renderer job gives the same fixed T61→T94 frame to a separate, pinned CPython
3.14.11 process with `-IBS -W error` inside the read-only, network-isolated
container on x86-64 and arm64. The child disables site loading, allows only
standard-library and fixed local module imports, and produces no diagnostics.
The existing pikepdf path still performs native xref, structure, page, stream
and warning agreement in the same qualification.

Preflight success supplies only serialized evidence. Processing, rendering
and release require the remaining agreement, package provenance and sandbox
gates below. The shared module uses the Python standard library and carries
the repository's AGPL-3.0-or-later licence. The qualification uses the
existing interpreter, package locks, notices and runtime limits.

Use the public qpdf headers and exported methods from the tagged release. The xref
stream setting ignores hybrid xref streams and is used alongside the
serialized preflight. The recovery setting governs the library's recovery
paths, with independent layout and fact checks guarding the full profile.
Native box rectangle and numeric convenience APIs can lose exact precision.
The page helpers may apply defaults or normalize attributes, so their
results supplement a bounded walk of the original dictionaries.
[Input, warnings and xref API](https://github.com/qpdf/qpdf/blob/v12.4.4/include/qpdf/QPDF.hh) ·
[Xref entry API](https://github.com/qpdf/qpdf/blob/v12.4.4/include/qpdf/QPDFXRefEntry.hh) ·
[Native object and stream API](https://github.com/qpdf/qpdf/blob/v12.4.4/include/qpdf/QPDFObjectHandle.hh) ·
[Page helpers](https://github.com/qpdf/qpdf/blob/v12.4.4/include/qpdf/QPDFPageObjectHelper.hh) ·
[Page-order API](https://github.com/qpdf/qpdf/blob/v12.4.4/include/qpdf/QPDFPageDocumentHelper.hh)

For raw comparison use `pipeStreamData` in raw mode into a capped comparator.
For Flate validate the one allowed filter and exact RFC 1950 framing under the
expected length cap first. Require the T50 header, complete checksum and EOF,
and reject dictionaries, extra members and trailing bytes. Compare the qpdf
decoded stream using the public overload with separate **success** and
**filtering attempted** results, zero encode flags, `qpdf_dl_generalized`
and retry disabled. Require a successful decode and attempted filtering for
Flate. Charge and cap every pipeline write before accepting or hashing it.
For plain data the bounded raw bytes are the decoded bytes. Discard provisional
hashes and counts on any failed pipe or warning. Restrict dispatch to the
approved decoder and require decoded output for Flate. Verify exact RGB sample size with checked arithmetic
before image decoding. Retain the T50 limits of 16 MiB decoded per stream,
32 MiB per document and the lower remaining set cap, and all separate source,
resource, image and drawing limits. Preserve T75's page tree depth of 32,
1,024 node ceiling and its separate 100,000-unit serialized-value and native
structure budgets. Apply equivalent bounds before allocation or resolving
another object.
[Pipeline API](https://github.com/qpdf/qpdf/blob/v12.4.4/include/qpdf/Pipeline.hh) ·
[Filter return semantics](https://github.com/qpdf/qpdf/blob/v12.4.4/include/qpdf/QPDFObjectHandle.hh#L1023-L1040) ·
[T50 stream framing](signing-pdf-streams.md)

The native page-content parser buffers joined content before its callbacks.
Sum each independently verified decoded occurrence and possible separators
before invoking it. Set a per-page and cumulative work ceiling and budget the
second decode and native heap. Preserve T61's page-local T60 operator and
stream-boundary checks. The stock CLI check also traverses document helpers
and runs a discard writer with all available decoders. Keep that path in
synthetic qualification. Establish equivalent warning coverage for the
bounded admitted subset before release, including warnings discovered only
during lazy parsing or decoding. If the public APIs miss a required check or
cannot bound it, keep release denied pending review.
[Native content parser](https://github.com/qpdf/qpdf/blob/v12.4.4/libqpdf/QPDFObjectHandle.cc#L1698-L1780) ·
[CLI check implementation](https://github.com/qpdf/qpdf/blob/v12.4.4/libqpdf/QPDFJob.cc#L740-L808) ·
[T75 syntax check baseline](https://github.com/pikepdf/pikepdf/blob/v10.19.0/src/pikepdf/_methods.py#L389-L436) ·
[T60 operator limits](signing-pdf-operators.md)

Route qpdf info, warning and error streams to private discard sinks and check
warning status internally. Only fixed outcomes cross the boundary. Suppress
exception text, PDF data, names, paths, digests and identifiers in diagnostics.
Run keyless and offline in the dedicated unprivileged service sandbox, with a
read-only runtime, a single scoped read-only input, and private scratch.
Keep namespace, mount, seccomp and network isolation, process-tree CPU,
memory, output and wall limits, and process-tree cleanup. Check cancellation
before reads, traversal, decode and handoff, and terminate the full job at
the external deadline to bound synchronous native work. Discard the entire
ordered result on disagreement, cancellation or any later slot failure.
[Logger API](https://github.com/qpdf/qpdf/blob/v12.4.4/include/qpdf/QPDFLogger.hh) ·
[Deployed sandbox requirements](converter-sandbox.md)

### Native page agreement

The synthetic T165 stage consumes a bound T164 frame. It snapshots each original
node's fields before consulting qpdf helpers. It permits 32 levels, 1,024 nodes
and 128 leaves per document and rejects duplicate, cyclic or detached page
identities. Box arrays and rotations may be indirect. Coordinates are direct
integers or reals under the T61 profile and must fit exactly in T48 millionths.
Each declared box must have positive extents. Only effective boxes are
intersected. The actual T61→T94 qualification includes a slot with invalid
geometry in fully overridden declarations. T165 denies that slot.

Only after the full original walk and reachability checks does T165 call
`QPDFPageDocumentHelper::getAllPages()`, then the public MediaBox, CropBox and
rotation accessors with copying disabled. It checks the exact handle and values
where the helpers implement inheritance and CropBox fallback. The original
walk supplies clipping and upright geometry. The pinned page-order helper may
repair a missing Resources dictionary and raise a warning. T165 denies that
case and discards the entire frame owner. On success it verifies the original
field handles, xref and T158 value projection again, and requires clean warning
and private diagnostic status throughout. Later resource and content stages
receive the saved declarations and the verified original handles.

The qpdf qualification runs this stage offline in the existing T138 sandbox on
both native targets, with the actual T61→T94 frames and additional bounded
synthetic controls. T75 qualification and T82 staging denial remain required.
This stage uses the existing qpdf pin, runtime limits and licence inventory.
The adapter and fixtures carry AGPL-3.0-or-later.
[Native page traversal and repair](https://github.com/qpdf/qpdf/blob/v12.4.4/libqpdf/QPDF_pages.cc) ·
[Public page helpers](https://github.com/qpdf/qpdf/blob/v12.4.4/include/qpdf/QPDFPageObjectHelper.hh)

### Native resource agreement

[T169](tasks/M4/M4-T169-signing-qpdf-resources.md) walks every saved T165
resource declaration before any resource normalization. It reads bounded
native dictionaries with explicit null entries and checks the T49 and T59
profiles for ProcSet arrays, simple WinAnsi Type1 fonts and DeviceRGB image
streams. Indirect definitions are cached under their exact generation-zero
identities and typed roles. Conflicting roles and detached declarations fail.
Detached scalars, empty dictionaries and arrays of those values follow the
T49 profile.

Each page inherits the nearest complete resource dictionary, including an
empty replacement. The pass compares typed names in unsigned decoded byte
order and checks the inline font sentinel, indirect font IDs, base fonts,
image identities and dimensions against T164. It accounts for declared
images even when every descendant overrides them. Exact RGB sample sizes
must agree with the frame's decoded lengths. The owner retains those native
streams for the subsequent payload comparison.

The native pass uses the separate 32,768-unit T49 structure and T59 resource
work limits per source. T59 resource work also has a 65,536-unit limit across
the ordered T61 set. Use the smaller of the per-source limit and the remaining
set balance, then feed the resource pass's remaining budget into the next slot.
A shared definition is checked once in its assigned role. Every alias counts
for each distinct resource dictionary using its name map, including fully
shadowed dictionaries, and each visible binding counts in page order. Distinct
and mapped image pixels count against the respective 16-million and 32-million
per-source ceilings and their remaining T99 set balances. The pass checks
cancellation during traversal and verifies the original layout and value
projection before returning. Diagnostics are fixed inside the T138 sandbox.

Both native inspector jobs exercise the real T61→T94 and T139→T164 pipeline
and bounded synthetic controls for inheritance, typed aliases, warnings and
budget boundaries. The ordered work control accepts two 32,768-unit slots
whose aliases are all shadowed, then rejects a third at resource agreement.
CI continues to require the T75 baseline and the T82 staging denial. T178
consumes the resource owner to verify every unique stream. T170 then checks
ordered content occurrences. This stage uses the existing qpdf and toolchain
licences and adds no dependency or configuration.

### Native unique stream payload agreement

[T178](tasks/M4/M4-T178-signing-qpdf-payloads.md) verifies every original
generation-zero stream claimed by T169, including fully shadowed RGB images.
The adapter compares the raw qpdf pipeline byte for byte with the T157
serialized span. Plain streams must also produce those exact decoded bytes.
For Flate streams, the already loaded zlib checks the T50 header, checksum,
exact end and output bounds before generalized qpdf decoding. Both decodes
must yield the same length and full SHA-256 digest as the admitted frame.
The public qpdf calls use zero encode flags and disabled retry. Generalized
decoding must report success and attempted filtering. Image measurements
retain the independently checked dimensions and exact RGB sample count.

The adapter retains measured metadata and the corresponding original native
stream and dictionary handles with the T169 owner. T164
reserves the unique stream counts and raw and decoded bytes once. T178 then
charges one work unit per object, stream setup and logical 1 KiB input
chunk, one per raw byte and two per decoded byte. Each stream is capped at
8 MiB raw, 16 MiB decoded, 40 Mi work units and 32,768 decoder output
chunks. Each document is capped at 2,048 streams, 8 MiB raw, 32 MiB decoded
and 80 Mi work units, subject to the smaller remaining T61 set balance.
The next slot uses the updated set balance, with the T169 resource work and
the T164 occurrence reservations already applied. The adapter checks
cancellation and private warnings throughout and discards the owner on
any disagreement. The T138 sandbox bounds synchronous native work.

The probe compiles with the runner's `zlib1g-dev` headers. It checks the
installed development and runtime packages against their package file
inventories and matching architecture and source revision, records header
and runtime digests, and verifies the compiler's resolved headers. Both
qpdf and the probe use the same mapped `libz.so.1` from the existing native
closure. The probe requires the compiled and loaded zlib versions to agree.
The adapter and tests carry AGPL-3.0-or-later. The existing runtime zlib
carries the Zlib licence and the package notices govern the included files.
There is no new runtime dependency or setting.
[Zlib streaming API and licence](https://github.com/madler/zlib/blob/v1.3.1/zlib.h) ·
[Qpdf stream API](https://github.com/qpdf/qpdf/blob/v12.4.4/include/qpdf/QPDFObjectHandle.hh#L1023-L1040)

Both native jobs exercise the actual T61→T94 and T139→T164 path and fixed
controls for empty and mixed streams, shadowed images, crossed evidence,
exact bounds, ordered set overflow, cancellation, failed pipes and late
warnings. T75 and T82 continue to run independently.

### Native ordered content agreement

[T170](tasks/M4/M4-T170-signing-qpdf-streams.md) uses the original T165 pages
after T169 resource agreement and T178 payload measurements. It checks missing
contents, single stream references and direct or indirect arrays, including
empty arrays. It resolves every occurrence in the original order, preserving
repeats and matching the exact frame claim and measurement under the same
native owner. T169's role checks apply to every stream, including fully
shadowed images. Only after resolving every page does T170 compare qpdf's
`getPageContents()` output to those same occurrence and identity checks. It
rechecks the original handles, stream dictionaries, layout and serialized
values. After those checks, it compares each unique native stream's raw
payload against its original source span and checks identity and warnings
around the read. Equal-length replacement can preserve the native identities
and numeric `/Length`. The byte comparison includes fully shadowed images
and uses the existing T164 raw reservation of up to 8 MiB per document and
16 MiB per set. The unfiltered pipe allows one write per logical 1 KiB of
original data, rounded up, with one write allowed for an empty stream.

T170 independently adds the measured decoded lengths for each occurrence.
The 8,192 occurrences and 32 MiB per source are subject to the remaining
T99 set balances of 16,384 occurrences and 64 MiB. T170 reconciles those
reservations from T164 and preserves T178's unique payload and work totals.
For a page with multiple occurrences, it reserves up to one separator byte
per boundary against separate limits of 8,191 per source and 16,383 per set.
The syntax stage receives the measured decoded lengths and conservative
joined length bounds in original page order. Failure or cancellation
discards the slot owner.

The existing native lanes run the actual T61→T94 and T139→T164 frames and
synthetic controls for the original forms, repetitions, shadowed images,
crossed claims, remaining set budgets, invalid records, equal-length
replacement of plain and Flate contents and shadowed images, raw pipe
callback bounds and late warnings.
The adapter and fixtures carry AGPL-3.0-or-later and use the existing qpdf
and toolchain. There are no new settings or dependencies. T114 renderer agreement,
package qualification and the deployed sandbox remain release requirements.
Staging stays disabled.
[Native page content helper](https://github.com/qpdf/qpdf/blob/v12.4.4/include/qpdf/QPDFPageObjectHelper.hh#L213-L217) ·
[Native content joining](https://github.com/qpdf/qpdf/blob/v12.4.4/libqpdf/QPDFObjectHandle.cc#L1698-L1721)


### Native page syntax

[T171](tasks/M4/M4-T171-signing-qpdf-syntax.md) calls the pinned public
`QPDFPageObjectHelper::parseContents` on original page handles. It first
completes T165, T169, T178 and T170 agreement, rechecks the original payloads
and reserves the syntax cost for all pages. T60's operand, rendering and
per-stream checks and T61's ordered admission remain mandatory.

The T178 decoded-byte pass also records bounded token offsets, widths and
kinds for unique content streams. The lexical guard excludes container
values, inline images and operators outside the T60 profile. It bounds
words to 64 bytes excluding the name prefix, literal strings to 4,098
serialized bytes and depth 16, and hex strings to 16 KiB. Each page has an
8 MiB joined upper bound including possible linefeeds. The pinned parser
uses a per-stream buffer and a second joined buffer. The lexical guard,
page cap and the existing 128 MiB T138 sandbox bound parser heap use.
T178 checks plain bytes or exact RFC 1950 framing and the decoded digest
before the parser can decode again. Syntax reserves the serialized input
and its logical 1 KiB chunks for each occurrence and twice the conservative
joined bytes for decoding and parsing. It charges setups, callbacks,
operators and the final raw comparison. Each source is limited to 128 Mi
work units, 700,000 callbacks and 100,000 operators, subject to the
remaining set balance of 256 Mi work units, 1.4 million callbacks and
200,000 operators. The checker preserves repeats, empty streams and original
order. It requires the exact joined length, callback positions, token kinds,
operator identities and EOF. After parsing it compares the original and
helper page, stream, layout and serialized facts again. Warning, cancellation
or disagreement discards the owner and yields an empty result. The
synchronous qpdf portions are also subject to the private sandbox limits.

Both native lanes run the exact T61→T94 and T139→T164 controls and the
shared synthetic syntax cases. The pinned T75 pikepdf and suppress-recovery
qpdf CLI comparison runs on identical synthetic bytes in the separate
offline qualification image. Both accept the ordered and empty cases and
flag the lazy invalid-name warning. The syntactically valid general PDF
operator and the split-word control are outside the native admission
profile. Native checks have the narrower T60 profile and the extra heap
cap. These comparisons qualify only the covered cases.

The pinned pikepdf and CLI checks also inspect linearization, require at
least one page, load document helpers and write to a discard pipeline
with broad stream decoding. The classic serialized layout excludes
linearized files and encryption. The native page tree requires at least
one page. The closed catalog and value profiles exclude AcroForm,
embedded files, page labels, outlines and named destinations. The CLI
also reports version, extension and encryption details. Native opening
checks the allowed header and trailer and denies extensions and encrypted
input. T178 measures every admitted plain or Flate stream, including
shadowed images. This covers the admitted decode profiles but does not
establish parity with the writer's traversal, lazy document-helper
warnings, specialized decode handling or pikepdf's dependency fallback.
Full warning equivalence remains unqualified. Keep T73 wheels and all
comparison tools in synthetic qualification and keep T82 staging disabled
pending independent equivalence and the remaining renderer and deployment
gates. The new code and controls carry AGPL-3.0-or-later and reuse qpdf under
Apache-2.0 and the existing qualification toolchains. There is no new
runtime dependency or setting.

[Qpdf page syntax API](https://github.com/qpdf/qpdf/blob/v12.4.4/libqpdf/QPDFPageObjectHelper.cc#L485-L493) ·
[Qpdf CLI checks](https://github.com/qpdf/qpdf/blob/v12.4.4/libqpdf/QPDFJob.cc#L736-L807) ·
[Pikepdf syntax checks](https://github.com/pikepdf/pikepdf/blob/v10.19.0/src/pikepdf/_methods.py#L389-L435)

### Complete native document set

[T200](tasks/M4/M4-T200-signing-qpdf-set.md) takes a trusted, immutable
descriptor inside the synthetic T138 sandbox. The descriptor contains an
opaque 32-byte job identifier, a document count from 1 through 8, one
entry per active slot and an absolute monotonic deadline. A slot contains
its zero-based ordinal, exact source byte length and 32-byte SHA-256.
The descriptor can narrow the existing set limits. The active ordinals
must match the descriptor order and all lengths must fit the per-source
and aggregate source limits. The producer supplies the descriptor
independently of the T94 frame and T149 projection.

The private coordinator pulls one pair of immutable views at a time.
T164 binds the exact source and projection to the descriptor. T165 checks
original pages, T169 checks resources, T178 measures unique stream
payloads, and T170 and T171 check ordered contents and syntax. The
T164–T171 frame balances carry forward together, including native
resource and stream work, separators, syntax callbacks, syntax operators
and syntax work. The separate T149 balances carry forward for source
bytes, projection bytes, objects, streams, raw bytes and value work.
These start at the existing 32 MiB, 36 MiB, 30,000, 4,096, 16 MiB and
200,000 set ceilings respectively. Syntax consumes the native slot owner
before the coordinator advances either balance or pulls again. No native
handles, bytes or measurements leave the coordinator.

The job is single-use and admits one synchronous reader. It checks
cancellation and the monotonic deadline before and after reads and at the
existing native checkpoints. An observed cancellation or deadline expiry
stops the job permanently. The reader must honor the checkpoint while
waiting, release the previous record before acquiring the next and
report an exact end of both inputs. The sandbox limits synchronous
library calls and the complete process. A denial discards provisional
balances and consumes the job. After the final expected slot, a further
read must report end with empty views. The only successful value is the
original private job identifier. Binding its uniqueness and lifetime to
a trusted caller is required for deployment.

Both native lanes exercise a single genuine T61 admission and T94
handoff over two ordered documents. T139 and T149 generate a separate
projection for each. The second source contains a shadowed image and
detached nulls with representable overridden geometry. The hosted
T75 controls compare the same two source slots individually. They
exercise the same page, resource and stream evidence, including exact
inherited crop and rotation, repeated contents and shadowed resources.
The native set controls cover reordered, skipped, replayed and extra
slots, changed source and projection, late failures, cumulative budget
exhaustion, cancellation and exact end. The existing T165 refusal of
unrepresentable overridden geometry and T171 warning controls still
apply. Full warning equivalence, including pikepdf's writer traversal and
dependency fallback, remains open.

Deployment requires a trusted source-version descriptor and job identity,
bounded authenticated transport with cancellable reads and exact end,
a verified process lifecycle and the independent T114 renderer check.
T82 still denies the affected lock for staging. The coordinator and
synthetic controls carry AGPL-3.0-or-later and use the existing qpdf,
zlib and qualification toolchains. There are no new runtime settings or
dependencies.

### Ordered preflight over private pipes

[T228](tasks/M4/M4-T228-signing-inspector-input.md) runs one trusted synthetic
parent, a site-free CPython preflight and the verified native inspector in
the existing T138 read-only, network-free sandbox. The parent takes the
ordered T94 bytes from the existing T61 fixture generator on standard
input. The same generator supplies the trusted source size and SHA-256
from each original snapshot independently of the frame. The parent creates
a fresh 32-byte job identifier, supplies the ordered expectations to each
child and uses the result once. Both children start in fresh interpreter or
native process images. Each child receives only the anonymous pipe ends it
owns and reports errors by exit status.

Descriptor 3 is each child's parent-to-child input. It begins with the
eight bytes `OCNPIP1\0`, the job identifier and a big-endian unsigned
16-bit count from 1 through 8. Each slot then has a big-endian 16-bit ordinal,
32-bit source size and 32-byte digest. The exact original T94 records follow.
Descriptor 4 runs from the preflight to the native inspector. It starts with
the same 32-byte job identifier and then carries the unmodified T149
projections. Each T94 and T149 header bounds the rest of its record before
allocation. The native inspector uses descriptor 7 to request the next
ordinal. The parent writes that T94 frame to both children. Preflight runs
the actual T139 scan and T149 projection and advances the existing frame
balances. The native inspector clears its previous record before requesting
the next slot and advances every T200 balance. It reads the two inputs
through physical EOF after the last slot. Preflight checks its own physical
EOF before sending the last projection.

Descriptor 5 in each child is the read end of the cancellation pipe.
The parent alone holds its write end. Closing it wakes both children.
The parent chooses one absolute `CLOCK_MONOTONIC` deadline for both
children and its own supervision. The native pipe transport and T200
use the same deadline directly through the Linux libstdc++ steady clock.
Nonblocking transfers check it at bounded read and write intervals. They
also check cancellation, including when waiting for input, EOF or output
space. The parent closes its endpoints and reaps both children. It holds
the native result from descriptor 6 privately until it matches the expected
job identifier, both output pipes reach EOF and both child exit statuses
are zero. A pipe, status, deadline or cancellation failure retires the
whole job. No slot results, raw bytes, diagnostics or paths are reported.

The native transport holds at most one T94 record of 16 MiB plus 507,968
bytes and one T149 projection of 9 MiB. T200 also retains its existing source,
projection and native work limits. The preflight holds one slot and its
bounded serialization. The kernel pipes are bounded and the fixture parent
holds at most 64 KiB of generated input. All processes share the existing
128 MiB sandbox limit and the existing CPU, process and descriptor limits.
The Linux supervisor and controls are AGPL-3.0-or-later. The sandbox uses the
existing pinned CPython under its included licence, qpdf under Apache-2.0
and zlib under its existing terms. No runtime setting or dependency is added.

Both native lanes run the real two-slot fixture. In the fragmentation
control, the parent sends the first 11 bytes of the first T94 header and
waits for the native reader to acknowledge a short read on descriptor 7
before sending the rest. The test then requires the whole ordered set to
pass. The cancellation control closes the cancellation writer while both
frame writers remain open and requires both children to exit before the
deadline with an empty result pipe. The other controls cover short and
excessive inputs, wrong slots and jobs, early and late child exits, blocked
input, output backpressure, a closed result pipe and pending EOF. T75
continues to run independently. This
qualification authenticates the endpoints only through trusted creation and
exclusive descriptor ownership in the synthetic sandbox. Deployment would
still need a trusted source-version descriptor and job identity, a reviewed
authenticated transport and verified isolation, full warning equivalence and
T114 renderer evidence. T82 still denies release staging.

### Official qpdf release record

[T182](tasks/M4/M4-T182-signing-qpdf-release-record.md) applies the T100
download policy to the fixed official qpdf 12.4.4 metadata URL. Each attempt
uses verified TLS and HTTP/1.1 over a direct connection. HTTP/1.1 prevents
curl from retrying refused HTTP/2 streams within an attempt. The minimum
curl and libcurl version is 8.4. The native qualification requires the official tag and a
published, stable release. It matches the URL, size and SHA-256 for all three
pinned assets before fetching any of them. Each downloaded asset still has
to match its pinned size and SHA-256.

Metadata lookup has one 22-second monotonic deadline. It allows three
attempts total, with up to 5 seconds to connect and 8 seconds per transfer,
shortened to the time remaining. Backoffs are 1 and 2 seconds, extended when
a valid server retry window requires it. Retry-After applies when present.
The rate-limit reset also applies when GitHub reports zero remaining requests. An unqualified 403 stops the lookup. A 429 without
a retry window calls for a minimum 60-second wait, so the lookup stops
within the shared deadline. Each response body is limited to 1 MiB and all
attempts share 2 MiB of body data, including incomplete responses. Curl's
header dump and transfer summary share a private output pipe limited to
16 KiB per attempt and 48 KiB over the lookup.

Retries cover only specific connection failures, timeouts, incomplete
HTTP 200 bodies and allowlisted service failures. Each attempt uses a
fresh private file and discards partial data. Before accepting a success or
retrying an HTTP status, the lookup requires one complete HTTP/1.1 final header
block with CRLF line endings and a status matching curl's transfer summary.
It rejects informational responses, other HTTP versions, extra or partial
blocks, trailers and malformed field lines. It accepts one bounded decimal
Content-Length, a single chunked Transfer-Encoding, or close-delimited framing
when both fields are absent. Conflicting fields, duplicate or invalid lengths,
unsupported transfer codings and framing that conflicts with a bodyless status
stop qualification. A connection failure or timeout without an HTTP response
can qualify for retry only when the header dump is empty and curl reports
zero status, zero body bytes and zero time to first byte. Oversize responses,
permanent, TLS and local failures, invalid release records and pin mismatches
also stop qualification with fixed diagnostics. Offline process controls feed
the bounded curl output pipe with synthetic header sequences, including 103
before a 200 or 503 and chunked HTTP/1.0. They verify first-attempt denials and
a valid HTTP/1.1 success after a service retry. Other offline controls verify
exhausted limits, cancellation, retry windows and late identity checks.
Both native Inspector jobs run these controls alongside the native probe,
T75 and T82. Staging stays disabled and the release gates below apply. The
scripts and controls carry AGPL-3.0-or-later and use the existing curl
toolchain under the curl licence. There are no new settings or dependencies.

[GitHub REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#exceeding-the-rate-limit) ·
[curl HTTP/1.1 option](https://github.com/curl/curl/blob/curl-8_5_0/docs/cmdline-opts/http1.1.d) ·
[curl header dump](https://github.com/curl/curl/blob/curl-8_5_0/docs/cmdline-opts/dump-header.d) ·
[curl write-out fields](https://github.com/curl/curl/blob/curl-8_5_0/docs/cmdline-opts/write-out.d) ·
[HTTP/1.1 message framing](https://www.rfc-editor.org/rfc/rfc9112.html#name-message-body-length) ·
[curl licence](https://curl.se/docs/copyright.html)

## Independent alternative

Apache PDFBox is a separate Java parser. The repository currently qualifies
PDFBox **3.0.7**, PDFBox IO and FontBox **3.0.7**, Commons Logging **1.3.5**
and Temurin HotSpot **21.0.13.1+2**, with exact JAR and native JRE digests.
The strict API is `PDFParser.parse(false)`. The `COSDocument` xref map
provides object keys and offsets and `COSStream` exposes raw and decoded
inputs. The 3.0.8 source has these APIs too. The 3.0.7 qualified role is
export coverage verification. A future source-inspector evaluation must
pin a supported release and its complete JRE and library set.

PDFBox would require an equivalent serialized preflight, strict and warning
controls, exact byte-name proof, bounded decoding and independent traversal
of the COS page tree and resource maps. Stock `PDPage` geometry uses
floating-point boxes. A viable adapter would need to prove exact lexical
decimal recovery from the low-level objects against the input, verify
normalized page traversal and diagnostics, and account for intermediate
decoder buffers before exposing a decoded stream. Applying a byte cap only
to the returned input is insufficient. The Apache and JVM licence and
corresponding-source requirements are documented for the existing runtime.
Direct qpdf exposes exact real strings and an output pipeline in the
already pinned native family. Keep PDFBox independent in the export
path and use a synthetic differential comparison for the source facts
its APIs can represent exactly.
[Qualified PDFBox inputs and licences](signing-pdfbox.md) ·
[Strict parser](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/src/main/java/org/apache/pdfbox/pdfparser/PDFParser.java) ·
[Native xref evidence](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/src/main/java/org/apache/pdfbox/cos/COSDocument.java) ·
[Page geometry](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/src/main/java/org/apache/pdfbox/pdmodel/PDPage.java) ·
[COS real values](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/src/main/java/org/apache/pdfbox/cos/COSFloat.java) ·
[COS stream decode](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/src/main/java/org/apache/pdfbox/cos/COSStream.java) ·
[PDFBox 3.0.8 release source](https://github.com/apache/pdfbox/blob/3.0.8/RELEASE-NOTES.txt)

## Native qualification and release gates

1. Implement the adapter against the recorded headers and verify runtime
   mappings, symbols, signed package provenance and exact dependency and
   licence inventories on both native architectures. Review warnings and
   current support of every component and the actual build toolchain. Repeat
   these checks whenever the pins or service isolation change.
2. Feed both architectures real synthetic T61→T94 frames. Require identical
   agreement outcomes and exact private fact comparisons across the new
   adapter and the T75 pikepdf baseline, with a separate PDFBox comparison
   where it has exact evidence. Cover ordered documents and pages, exact
   inherited fractional geometry and crop origins, rotated crops, direct
   and indirect declarations, fully overridden boxes and resources, shared
   map/font/ProcSet reuse and high alias counts, non-ASCII byte names, repeated
   and empty content, detached and nested direct nulls, and every stream's
   full decoded digest including shadowed images.
3. Exercise inert synthetic denials at each boundary. Include wrong slot,
   modified bytes and claims, malformed or oversized frame and EOF, offset
   or generation disagreement, invalid references and roles, reversed
   contents, resource and budget mismatches, disallowed profiles before
   native open, Flate framing and length disagreement, native warnings
   after a successful serialized preflight, incomplete native decoding
   and diagnostic suppression. Verify complete-set failure, bounded memory
   and work, and deadline and cancellation of blocked reads and children.
   Preserve the native T73/T74 synthetic checks and all existing denials.
4. Build the separate Pillow-free inspector and renderer from the approved
   manifests. On both architectures require the current T82 preflight to
   deny the existing synthetic lock before staging. Also require the
   candidate's release checks to deny each affected wheel digest and
   Pillow/PIL in a candidate staging inventory, including a renamed
   artifact. Verify layer and runtime inventories and their loaded
   identities. Keep affected artifacts out of the candidate build context.
5. Require [T114](signing-renderer-facts.md) on the same bytes and the exact
   qualified Poppler/Splash build. Before any bitmap allocation compare
   the complete ordered set's actual page references, order, full-precision
   effective boxes, origins, normalized rotation and post-clamp crop and
   draw plan. Bind every bitmap to that plan and verify the resulting size,
   144-DPI scale, glyph assets and masks, clipped rotated RGB pixels and
   no hidden fit or rescale. Retain T76's bounded offline rendering and
   denial controls. Repeat the service sandbox tests on both target
   deployments.

Release remains denied until the exact native adapter and T114 renderer
implementation pass review, every required agreement and negative test passes
on both native targets, exact inputs and bundled source and notices are
approved, and the actual deployed isolation policy passes. Keep the existing
release approval map empty for the affected lock. This decision adds no
dependency, runtime configuration or rollout action.
