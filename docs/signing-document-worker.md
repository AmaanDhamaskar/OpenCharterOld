# Private guest document worker

The private worker consumes a genuine [T230](signing-disclosed-requests.md)
handoff once. It carries the original preview or download through
[T240 and T241](signing-document-release.md), each on its own qualified
[T113](signing-transaction.md) connection. The worker verifies the exact T229
command proof, authenticates the T224 disclosure against the T10 chain and
matches the live T233 authority, T79 review, T231 stage, ordered grants,
selected T71 rendition and complete artifact set. The raw cookie, tab proof and command proof stay in the credential worker.

## Database exchanges

The adapter's outside-lock authorization reader supplies authenticated
committed T04, T79, T224 and T231 observations and the live T233 projection
with fresh database times. It supplies the PostgreSQL T241 scope digest of
that projection with the two observation times omitted. A qualified reader
assembles the full inputs and disposes of transient frame reads. All of its
transactions close before it returns. T240's short authority transaction
matches the independently verified scope to the fresh locked reply and
submits the exact verdict. T241 uses a fresh outside-lock verification and
atomically re-resolves the original scope in the release command. No frame
processing or review hashing runs under either worker authority transaction.

Call the before-submit guard immediately before the finish or accept
command. The next command is COMMIT or ROLLBACK. Call the before-commit
guard before sending COMMIT. Report the same selector, physical backend,
transaction ID, authenticated login and tentative result only after the
original COMMIT command tag and idle ReadyForQuery. Include the original
locked `checkedAt` with the T240 acknowledgement. Cancel and retire the
connection on uncertainty. Recovery reads cannot authorize delivery.

After each acknowledged commit the independent reader supplies the fresh
committed audit. Hydrate preparation evidence from the immutable row and its
saved `release_request`, reconstructing its selection and artifact manifest.
The original physical transaction, reviewed authority, command, exact
arguments, stage, link, grant, preparation and journal must all agree. After
release the worker verifies the unique committed audit and a third live
authorization snapshot. The T10 head must be the one exact viewed or
downloaded event for this assignment, review and release ID, with the prepared
head as predecessor. Refuse delivery on uncertainty, any intervening change
or a missing audit. A lost response leaves a committed authorization spent.

## T252 artifact contract

The private artifact adapter receives the exact scope only after confirmed
preparation and a fresh matching audit. Its scope carries the tenant, envelope,
review revision and commitment, operation and preparation IDs, original T113
transaction, audit time and T233 digest, initial journal, mode, selected grant
and rendition, complete ordered manifest, authorized output kind and exclusive
deadline. Authenticate and independently match the corresponding preparation
and currently live custody before any protected frame read. Never trust
locator possession alone. Preserve the [T88](signing-service.md#artifact-transfer-and-verification)
limits, check T79/T231 and the complete ordered T71 frame set, and enforce
mode-specific source and renderer qualification. Standard rendition and
manifest key versions use the positive safe-integer range accepted by
envelope storage and T79. Sealed key versions are null. The ungranted frame
metadata and frame contents stay inside the qualified artifact process.

Return a new one-use lease with an exact scope echo and the measured
`{ kind, sha256, bytes }` for only the selected representation. Reads accept
a requested count of at most 64 KiB, transfer ownership of exactly that many
fixed non-shared bytes and return `undefined` at EOF. The next read after the
declared byte length must return EOF. The worker zeroes read buffers after
copying and verifies the complete bounded private copy, format, length and
digest before T241. Dispose immediately fences pending reads, clears privately
staged output and retires processing resources. The worker waits for successful
disposal under current custody before proceeding to T241. Cancellation clears
the worker's copy without waiting for disposal. A disconnect or custody loss
must abort the original signal,
and the qualified database transport must provide the synchronous current
custody and revocation check throughout the operation. Loss of that feed denies
release. The worker zeroes owned retained response bytes as it emits or
discards them. Transport-owned chunks remain under the transport's cleanup
contract.

The private T252 adapter consumes a one-use context from the original T242
commit and audit. Its reader independently resolves current authority and
T04, T79 and T231 metadata before fetching the pinned rows, in original
then rendition order for each slot. Each read is bounded by the exact
canonical Base64 length and a separate 64 KiB metadata allowance. The
independent review and journal projections have a 4 MiB private budget. The
reader must apply that bound before buffering the database reply. The
adapter measures the full decoded frame and matches the review and journal
before opening any standard content. It accepts unlinked reviews and the
T79 Governance consent profile supported by T242. Unsupported links deny.

Standard processing checks live custody after verification before retrieving
the envelope key and again after the Vault read before opening each source.
It compares the opened source's measured bytes and digest with the
independently authorized Vault version. An isolated source observer verifies the
actual source page set. The normalized PDFs use the T144 profile and
the T145 field geometry checks for the complete T79 set. The adapter
rechecks live custody after field mapping immediately before copying the
selected PDF. The qualified preview renderer receives only that PDF and returns
the bounded OCGP representation with its source digest. Preview custody
holds only the rendered pages. Sealed processing never resolves a key,
opens a frame or calls either processor.

Deployment must qualify the source and preview observations, exactly
bound the driver buffers and independent metadata projections, and
use one full-set job at a time per artifact lane. Configure at most the
T88 384 MiB process allowance, with separate sandbox and transport
budgets. Measure RSS and backend peaks at the limits and under concurrent
lanes before activation. The reader and processors must independently
enforce exact scope, cancellation, time, memory and scratch limits. Their
disposal must fence pending work, close connections and retire scratch
on interruption, replacement or custody loss. The reader acknowledges
completed retirement by returning or resolving to `true`. The T88 process
reservation stays held until retirement is acknowledged, pending adapter
work has settled and late owned bytes have been cleared. This includes the
selected PDF copy even when cancellation has already denied the request.
Failed cleanup or unconfirmed retirement keeps the process unavailable.
The adapter is private and adds no packages, licence obligations,
environment variables or production bindings.

## T256 response framing

Success is one 200 response on the admitted POST. Require the exact permitted
representation and consume it fully within the original request and the
exclusive `OpenCharter-Document-Expires` deadline in Unix epoch milliseconds.
`Content-Length` is the positive decimal byte length of the complete body.
`Content-Digest` is RFC 9530 `sha-256=:<canonical padded Base64>:` for the
entire body. The browser must verify the full representation and deadline
before presenting it, and discard temporary data on interruption or loss of
authority. All successful responses have private no-store, no-referrer, a
deny-by-default CSP and nosniff. The transport must preserve these headers
and the exact body without transformations, caching, partial delivery via
HTTP ranges or replay.

| Authorized output | Content-Type | Body | Size |
| --- | --- | --- | --- |
| Standard preview | `application/vnd.opencharter.guest-preview` | OCGP v1 pages | At most 25 MiB |
| Standard download | `application/pdf` | Exact opened normalized PDF with fixed `attachment; filename="document.pdf"` | T71 frame length less 33 bytes, at most 24 MiB |
| Sealed preview or download | `application/octet-stream` | Exact selected T71 normalized ciphertext frame | At most 16 MiB plus 33 bytes |

OCGP v1 starts with four ASCII bytes `OCGP`, a version byte of 1, a zero
reserved byte and a big-endian unsigned 16-bit page count. The count equals
the selected rendition's reviewed count, from 1 through 128. Each page in
review order consists of big-endian unsigned 16-bit width and height, a
big-endian unsigned 32-bit length, and exactly that many bytes of packed
opaque 8-bit RGB pixels. There is one row per image row, top to bottom, with
three bytes per pixel from left to right. These bytes contain no padding,
compression, color profile, embedded metadata or other sections. Width and
height are 1 through 4,096, their product is at most 16 million, and the
length is exactly three times that product. There are no trailing bytes.
Blank pages have the same framing and carry their checked raster samples.

The response contains no storage URLs, proof echoes or input-supplied headers.
The worker streams at demand in chunks of at most 64 KiB. It checks the
original abort signal, independent revocation, and deadlines until the final
chunk. The worker bounds overall custody to 30 seconds and honors earlier
workload, request, review, flow and session deadlines. Cancellation during a
response errors the unfinished body and clears retained output. A denial
before delivery uses the fixed private guest error. Every later attempt
requires a newly admitted request and original committed preparation.

## Qualification

Run the checked document qualification through the existing isolated
invitation harness with the pinned race image and a frozen workspace install.

```bash
bash scripts/db/agent_run_authority_race.sh --signing-invitation-claims
```

The checked profiles reuse real T199 verification and T224 disclosure to
admit signer and viewer requests through T230. Separate synthetic tenants
exercise the narrower grant, standard download, rendered preview and exact
sealed ciphertext. The harness commits T240 and T241 on distinct T266 login
connections. Its independent reader reconstructs the committed preparation
and release, re-reads the complete review and verifies the full T10 chain.
The protected reader fetches each ordered frame from the committed revision
before T252 checks the bytes. The fixture measures response length and digest
against the release and resolves its single recipient event and previous head.
It forces an actual preparation commit failure, drops the release confirmation,
substitutes a different document's rendition, expires a preparation and revokes
a session between the outside-lock check and release. A partial preview stream
is interrupted after its first 64 KiB chunk. Once the preparation reservation
expires, a replay of the original handoff with an active signal and a fresh
deadline makes no database exchange and leaves the audit unchanged. A fresh
admission produces a distinct preparation and release. The standard signature
fixture also uses the single-transfer entry point for one director's preview
from the already committed Governance consent review, using the original source
bytes, normalized PDFs and key from the drawing fixture. The checked worker
reads the original committed frames and uses the release in the ensuing
signature exchange. It reads the T116 consent and signature receipt pairs for
any earlier standard signatures in the journal prefix.

The fixture uses real encrypted inputs and normalized PDFs. Vault version and
key retrieval, source observation and preview rendering use synthetic local
adapters. The psql pipe checks the original commit tag and command completion.
It models the idle protocol field because psql does not expose the raw
ReadyForQuery byte. The fixture measures successful request times against a
2.8-second request window and uses a 7,000-byte cap per stored frame, an
8 KiB SQL input ceiling and a 16 KiB psql reply ceiling. The isolated database
uses local sockets without external network access. The launcher selects the
profiles with a fixture-only environment flag.

Deployment qualification still includes raw T113 protocol evidence, independent
readers and processing, real Vault and custody bindings, production-size memory
and concurrency measurements, and T256's browser validation and disposal.
The private worker uses the existing signing proof configuration. The fixture
adds no product configuration, dependencies or licence obligations. The code
is AGPL-3.0-or-later.
