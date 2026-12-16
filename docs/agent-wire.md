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
class IDs come from authorized selections. Vault and obligations commands carry a bounded
question. Financing carries the explicitly submitted question. Build model messages through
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
Fully diluted amounts preserve Equity's exact common-equivalent strings, including
`numerator/denominator` fractions. Vault answers and record summaries can carry up to eight
unique original spans across two documents, with one version per document and up to 128
reviewed terms per document. Ledger evidence uses unique row IDs, OCF IDs and posting
positions within each revision. It is ordered by numeric posting revision and then position,
with gaps allowed for cutoff filtering. Original spans that overlap on the same page of a
document version must agree at each shared UTF-16 offset. Occurrence numbers count
overlapping exact matches from the beginning of that page. Original and reviewed spans
with the same quote and offset must have the same occurrence. Later offsets for that
quote must have higher occurrences. The decoder bounds each count increase by the
matches confirmed by supplied text and the maximum number of starts that can coexist.
Starts in a gap can contribute when they agree with supplied text and with each other
where they overlap. The decoder applies these bounds per quote and leaves evidence
provenance to the audited reader.

Per quote, the decoder classifies candidate starts against known text using linear
prefix comparisons. The count scan uses a running maximum for disjoint matches and
sliding maxima for compatible overlapping shifts. For a quote of length L, its
overlapping shifts form O(log(L + 1)) groups of evenly spaced shifts. To see the
bound, take a prefix that is also a suffix of the quote and let p be its shortest
period. If p exceeds half the prefix length, its longest proper matching suffix has
less than half the length. Otherwise, the Fine–Wilf theorem implies that its periods
up to the prefix length minus p are exactly the multiples of p. These give one group
and leave only shorter prefixes of length less than p. Greedily grouping shifts by
spacing uses at most two groups per such group. Each start enters and leaves a sliding
maximum at most once per group, so the count scan takes O(P log(L + 1)) time and
space for P starts. A page has at most 65,536 starts, quotes have at most 2,048 UTF-16
code units and reviewed spans lie inside original excerpts. The frame byte limit
caps the total evidence. Route deadlines,
transport authentication and access checks are configured in the integrations. This module
adds no settings, dependencies or credentials. It uses standard Node.js 24 and browser
UTF-8 and stream APIs and existing Zod 4.6.7 (MIT). OpenCharter code uses AGPL-3.0-or-later.
Tests use fictional data and no providers.
