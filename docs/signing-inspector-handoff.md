# Private standard PDF inspector handoff

The isolated PDF job authenticates the version selected for each reviewed slot,
measures its length and creates an in-memory Blob. It runs
[T61 source admission](signing-source-admission.md) on the complete ordered set.
To open the private handoff, pass the actual successful admission result, the
trusted T29 input projection, the original checked review and the original
abort signal to `createPdfInspectorHandoff`. The result must come from the
same process and the same module instance. The handoff matches the original
ordered IDs, versions, lengths and page counts. Sealed inputs are ineligible.

A successful admission opens one handoff. Call `nextFrame` with zero-based
ordinals in trusted review order. Finish inspecting and release each frame
before requesting the next. A skipped, repeated or concurrent selection
invalidates the handoff. Keep the source copy, frame, digests, measurements
and inspector results inside the isolated job. Transfer the current frame
only on the job's private inspector channel. The frame contains no document
or company IDs, credentials, paths or runtime options.

The handoff reads the admitted Blob's private immutable slice, checks T39
and T48 again, then uses T60 to check the static structure, resources and
streams and each drawing occurrence on the same reader snapshot. It checks
page identities, order, boxes, rotation and dimensions against T61. It
copies the original bytes into the frame. A caller can change its frame
buffer, so keep the returned owned buffer in trusted custody. Checking a
digest establishes source-to-facts binding within this channel. The job
establishes provenance through the original T61 result and trusted custody.

## Version 1

All integers are big-endian. An identity is a u16 object number followed by
a u16 generation. Generation is zero in this profile. Real object numbers
are 1 through 16,383. An inline font has the distinguished identity (0, 0).
The frame has exactly three sections.

| Header field | Size or value |
| ------------ | ------------- |
| Magic | Eight bytes `4f43504446494e00` |
| Version | u16, 1 |
| Reserved | u16, 0 |
| Facts length | u32 |
| Source length | u32 |
| Facts | Exactly facts length bytes as below |
| Source | Exactly source length bytes of the original admitted PDF |

The facts section starts with the following fixed fields in order.

1. Slot ordinal and document count, both u16. Count is 1 through 8 and the
   ordinal is less than count.
2. SHA-256 of the source bytes, as 32 raw bytes.
3. Trailer Root identity.
4. Object, name, stream and page counts, each u16.

The remaining fact records appear consecutively in this order.

- **Objects.** All in-use identities in ascending object number, including
  the root and any permitted detached values. T39 requires the complete
  generation-zero sequence. The xref free sentinel is excluded.
- **Names.** Distinct decoded names that appear in page-local font and
  image maps, sorted by unsigned byte sequence. Each record contains a
  u16 length followed by exactly that many name bytes, without the leading
  PDF slash or lexical escape syntax. Length is 1 through 1,024. Interning
  keeps long or shared names from inflating repeated page maps. T38 rejects
  zero bytes and maps each remaining decoded octet to one JavaScript code
  unit. The frame preserves those octets, including escaped whitespace
  and bytes above 127, without UTF-8 conversion or normalization. An
  independent inspector must fail closed if its API cannot obtain the
  corresponding bytes.
- **Streams.** All admitted stream identities in ascending object number.
  Each record has the identity, a u8 role (0 contents, 1 RGB image), a
  u32 raw payload length, a u32 decoded length, u16 width and u16 height,
  and 32 raw SHA-256 bytes of the full decoded payload. The dimensions
  are both zero for contents. RGB means three 8-bit samples per pixel
  in DeviceRGB. This table also includes image streams declared only
  in an overridden resource dictionary.
- **Pages.** In page-tree Kids order. A record starts with the page
  identity, followed by three boxes in order of effective MediaBox,
  effective CropBox (MediaBox when absent) and visible intersection.
  Each box contains left, bottom, right and top as four signed i64
  coordinates in millionths of a PDF point. Then come clockwise rotation
  (u16 degrees, one of 0, 90, 180 or 270), upright pixel width and
  height (u16 each at 144 DPI) and contents, font and image counts
  (u16 each).
  - The contents list contains the stream identities in page order and
    preserves every occurrence, including repetitions.
  - Each font mapping contains a u16 zero-based name index, the font
    identity and a u8 base font (1 Courier, 2 Helvetica, 3 Times-Roman).
    Every font is Type1 with WinAnsiEncoding. Inline font definitions are
    distinguished by their page and resource name.
  - Each image mapping contains a u16 name index and the image stream
    identity.
  - Sort font and image entries separately by ascending name index.
    Shared bindings recur on each page that inherits or defines them.
    The two namespaces are independent. Several names can reference
    the same image or indirect font.

The consumer first bounds the header and record counts, checks section
lengths against each other and the available bytes, and validates each
item length before allocating or reading it. The name table includes
only used names. Reject noncanonical order, duplicate table keys,
missing or extra records, invalid enum values and references, invalid
geometry, length or digest disagreement, truncated frames and bytes
after the declared source. Use one complete frame per invocation.
Require the independently decoded source to agree with the entire
facts section.

## Private decoder

The offline inspector calls `read_frame` with a blocking binary channel and
the ordinal and document count from the trusted job. The sender closes its
write end after the source so the decoder can require EOF. The decoder
checks the fixed header before reading records, then charges counts,
lengths and projected geometry as it reads. It verifies SHA-256 over the
exact source bytes and returns immutable bytes and tuples. Real object
identities are represented by their number after validation of generation
zero. The inline font sentinel is represented by zero. PDF names stay as
raw bytes, and page order and repeated occurrences are preserved.

Start an ordered set with one `FrameBudget` and pass the remaining budget
returned by each successful call to the next invocation. The decoder
enforces both the per-document limits and the remaining set limits for
projected pages and pixels, source and stream bytes, stream count, unique
image pixels, mapped image pixels, resource bindings and content
occurrences and bytes. Each mapping or occurrence is charged again even
when it references a shared object. Parser work, operators and other
source-only limits still require the upstream admission and independent
interpretation.

The decoder processes facts incrementally. It retains at most one
bounded source buffer plus its immutable copy during reading, at most
8 MiB of name bytes, and count-bounded object, stream, page and binding
records with temporary indexes. It reads the source at most once, hashes
it once and performs bounded work per record and per name byte. A
blocking read can still wait for input or EOF. The caller must enforce
the external wall-clock deadline and CPU and memory limits, discard the
whole job on failure, and release the frame before opening another.
Invalid, incomplete or unreadable frames yield only
`invalid_pdf_inspector_frame`. A successful frame is still a set of claims.
T75 must independently interpret the PDF and compare every fact before
any rendering is authorized.

## Limits and lifetime

T29 still caps source bytes at 8 MiB per document and 32 MiB per set,
documents at eight, pages at 128 and 200 respectively, and render
dimensions at 4,096 per side and 16,000,000 pixels per page. Apply any
lower operational cap at ingress. T48 also caps 128,000,000 projected
pixels per document and 256,000,000 per set. T61 applies the individual
and remaining cumulative stream, resource and operator limits before
any handoff. T39 permits 16,383 active objects. T50 permits 2,048 streams,
8 MiB raw and 32 MiB decoded per document, and 16 MiB decoded per stream.
T59 bounds page resource bindings and distinct names by its 32,768 work
units. T60 permits 8,192 content occurrences per document.

A document's total distinct decoded name bytes cannot exceed its source
length because each distinct name has a separate source key. The facts
limit is the source length plus 507,948 bytes, derived from the fixed
prefix and maximum object, name-prefix, stream, page, content and
resource binding counts. The encoder measures the exact facts length
before allocating the frame. Across an ordered set, cumulative facts
are at most 32 MiB plus eight times the same overhead. Only one frame
is live at a time under the job contract.

Handoff repeats admission parsing and decoding once per selected document.
Its ordered, single-use receipt ensures that a replay covers a prefix
of the same immutable T61 set at most once. The deterministic replay
therefore stays within the initial document and aggregate ceilings.
Provision the job for the initial admission and replay, plus all
independent checks. Frame construction hashes at most the source length
and T50's decoded bytes once each, with a cumulative ceiling of 32 MiB
source and 64 MiB decoded. Budget memory for the admitted Blob set, a
current source copy, the reader snapshot, decoder queues and retained
current-document data, mappings and the current frame. Keep renderer
work in its own phase with T29 and T48 bounds.

Use the same abort signal for admission and handoff. Check it before
opening, around asynchronous work and before the frame returns.
Errors expose only fixed codes. On cancellation, timeout or any source,
handoff or inspector failure, discard every partial result for the set
and terminate the job at the external deadline. JavaScript's signal
cannot preempt synchronous parsing or hashing. The external sandbox
limits memory, CPU, wall clock and process lifetime.

## Synthetic exchange controls

From the repository root with the frozen dependencies installed, write
the first or second synthetic frame with Node 24.

```sh
node scripts/signing/pdf-inspector-fixtures.mjs 0 > fixture-0.bin
node scripts/signing/pdf-inspector-fixtures.mjs 1 > fixture-1.bin
```

Both fixtures come from one real T61 admission. The first contains
static text, shared fonts and image aliases, distinct object and page
orders, duplicate content occurrences, a fractional crop and rotation.
The second contains a blank page with a shadowed image resource. The
workspace tests also decode the frame independently of the encoder and
verify the control facts and exact source bytes.

The PDF inspector qualification workflow uses pinned Node and the frozen
signing dependencies to generate one fixture at a time. It pipes each
fixture to a separate decoder control inside the same read-only, networkless
T74 container used by the renderer checks. The controls compare the exact
facts on both native architectures and exercise partial reads, malformed
facts and budget failures. Only fixed outcomes are published. To run the
same controls locally, pass the absolute path to the pinned Node binary
as the optional fourth argument to the
[T74 qualification command](signing-renderer-runtime.md#reproduce-the-checks).

This handoff has no deployment configuration and adds no dependencies or
bundled assets. Code, documentation and fixtures use AGPL-3.0-or-later.
The encoder uses Node's existing crypto module for SHA-256, and the decoder
uses CPython's standard-library `hashlib`.
