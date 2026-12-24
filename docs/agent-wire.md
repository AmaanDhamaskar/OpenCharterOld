# Private assistant wire protocol v1

The web server and private worker exchange a strict JSON request and a UTF-8 stream of
newline-delimited JSON frames. Use `encodeAgentRequest`, `parseAgentRequest`,
`encodeAgentFrame` and `readAgentStream` from `@opencharter/core`. Use the supplied encoder
on both sides. The decoder requires JSON.stringify spelling, one LF per frame and no BOM.
Malformed UTF-8, duplicate JSON members, extra fields and unsupported versions fail closed.

## Request and authority

The request carries `version: 1`, `binding: { runId, requestId, run }` and a tagged
`command`. The binding carries the trusted T02 interactive run, including company, actor,
membership UUID and six-digit UTC membership version, workspace and exact task. Use a
server-generated request UUID for each submission and preserve it for an exact retry.
Resolve identity, membership, task and resource scope using the verified session and current
record. Authenticate the private transport and rederive the live grant independently on the
worker. The request is a description of the selected run and establishes no authority.
[Run grants](agent-grants.md) · [Run authority](agent-run-authority.md)

A capitalization command pins the ledger revision, cutoff and typed question. Holder and
class IDs come from authorized selections and retain their exact OCF spelling. Vault and
obligations commands carry a bounded question. Financing carries the explicitly submitted
question. Build model messages through
T05 with labelled text and opaque source handles. Keep the wire envelope, run binding,
trusted identifiers and closure selection on the server.
[Input boundary](agent-inputs.md)

A closure command carries the deliberate obligation selection, displayed revision and exact
evidence document and version. Validate provenance and current access and use the T13
proposal path. An exact receipt can end the stream in `pending_action`. Later decisions and
execution require their own authorized paths.
[Closure proposals](agent-actions.md)

## Stream and presentation

Frames echo the exact request binding and use consecutive sequences from zero. Progress begins
with `accepted` and may advance through `working` and `verifying`. A failure may end a stream
before progress. Exactly one final frame ends the stream. The decoder yields progress as it
arrives and holds the final outcome until a clean EOF. A truncated stream, wrong binding,
invalid order or trailing bytes fails with `invalid_stream`. Pass an `AbortSignal` to cancel
the read. Cancellation fails with `cancelled` and withholds any buffered result.
The stream adapter must supply nonempty byte chunks. Use the route's deadline to bound
how long it can wait for EOF.

Final results carry verified ledger bundles, exact vault spans and review decisions, typed
obligation facts, drafts, a pending receipt, an incomplete reason or a fixed failure code.
Financing terms always require confirmation. Render all source strings as escaped text,
including quotes containing literal markup or URLs. Build links only from verified typed
citation fields and reauthorize at navigation. Recheck live authority before releasing data.
Project events for the browser and keep the private envelope server-side. The protocol checks
correlation, task and framing. The authenticated transport and reader or proposal adapters
verify sender identity, evidence and receipt provenance.
[Ledger answers](agent-ledger-answers.md) · [Vault answers](agent-vault-answers.md) · [Drafts](agent-drafts.md)

The request limit is 8 KiB, each frame allows 128 KiB before LF, and the entire stream
allows 256 KiB including delimiters. The frame count and evidence lists also have fixed
bounds. Native share totals are exact, unsigned whole-number strings of up to 515 digits.
Fully diluted amounts preserve Equity's exact common-equivalent integers and
`numerator/denominator` fractions, with up to 512 digits per component. Ledger evidence
uses unique row IDs, OCF IDs and posting positions within each revision. OCF IDs in
selections, reporting bases and citations are nonempty strings of up to 256 UTF-16 units.
They preserve whitespace and Unicode exactly and reject NUL and unpaired surrogates.
The ledger reader supplies row UUIDs, within the wire's 256-unit row ID limit.
Evidence is ordered by numeric posting revision and then position, with gaps allowed for
cutoff filtering.

Use `projectLedgerWireSubjectLabel` to copy an optional T23 presentation label into an
answer. It preserves empty labels and whitespace within the 200 UTF-16 unit limit.
If T23's truncation splits a surrogate pair, the helper projects the complete prefix.
Keep the label as escaped display text and use the exact identifier for navigation.

Vault answers and record summaries can carry up to eight unique original spans across two
documents, with one version per document and up to 128 reviewed terms per document.
Vault citations preserve nonempty stored titles verbatim, including whitespace, up to 255
Unicode code points. Titles exclude NUL. Citation text is well-formed Unicode. Quotes
preserve exact source text, including embedded NUL. Page numbers are one-based and
capped at 256. Offsets are bounded by 65,536 UTF-16 units per page. Original quotes
can span up to 2,048 UTF-16 units and must contain text after whitespace trimming.
They must agree at each shared offset when they overlap on the same page of a document
version. Reviewed quotes and values allow up to 512 UTF-16 units. Reviewed quotes
must match the text at their offsets inside an original excerpt. Decision IDs are
unique within the review list. Each document, version, page, span and field combination
can appear once.

For each reviewed span, the wire derives the proposal value from the exact quote
using M1 extraction rules. The quote must already be trimmed. Free-text fields
must contain a Unicode letter or number and retain their exact text. Dates normalize
from full month names or ISO dates to valid ISO calendar dates. Amounts normalize
from supported currency codes and decimal text to the canonical currency and decimal
spelling. A confirmation must equal the derived proposal value. A correction
requires a valid original quote and is checked independently. Free-text corrections
must contain a visible character and preserve exact text, including whitespace and
embedded NUL. Date and money corrections must already use canonical spelling.
[Correction formats](term-decisions.md#correction-formats-for-t17)

Use `projectVaultWireEvidence` from `@opencharter/core` with the authorized T24
answer or the `documents` from a T25 record draft. The helper copies document ID,
version ID, title, page, half-open UTF-16 offsets and the exact quote. It adds
field, decision ID, action and reviewed value for reviewed terms. It returns
`undefined` if the evidence fails the wire schema. Keep read and draft status
when selecting an answer, partial result or draft. The complete frame still
needs to pass the encoder's validation and byte limits.

The authenticated document reader verifies the source against the exact document
version and uses the complete page to check scalar boundaries, including qualifiers,
ranges and adjacent text beyond the excerpts. T24 computes occurrence from the full
audited page for its internal citations.
Wire citations identify the exact passage by document, version, page and offsets.
The encoder and decoder reject an `occurrence` field on any citation. Partial
excerpts do not establish full-page counts. On navigation, reauthorize live
access to the cited document and exact version before opening the page and
highlighting the UTF-16 span.

Route deadlines, transport authentication and access checks are configured in
the integrations. The protocol uses standard Node.js 24 and browser UTF-8 and
stream APIs and existing Zod 4.6.7 (MIT). OpenCharter code uses AGPL-3.0-or-later.
Tests use fictional data and no providers.
