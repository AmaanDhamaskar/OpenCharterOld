# Reading the Equity ledger

Server code calls `readEquityLedger({ companyId, userId })` from
`apps/web/lib/equity/ledger-read.ts`. Pass the company and user IDs from the authenticated
workspace context. The reader verifies the Supabase caller and default company independently and
checks the caller's current membership for that company. Admins have Equity read access by default.
Members, counsel and finance need the Equity assignment. The caller bearer is used for every
PostgREST request under row-level security. Reads are uncached and redirects are rejected.

Worker handlers can call `createSupabaseEquityLedgerReader(env)` from
`apps/worker/src/equity-ledger.ts`. Pass the [verified T26 grant](equity-transport.md#handler-boundary)
and the request's abort signal to the returned reader. The factory returns `null` when the
worker's existing Supabase configuration is invalid or missing. The worker uses the grant's
authenticated company and actor IDs and requires the live membership's ID, version, role and
scopes to match the grant. It checks the original bearer with Supabase Auth before reading and
again at the snapshot anchor. The read is an internal helper. T26 command registration happens
separately.

Both adapters use the Node-only `@opencharter/core/server/equity-ledger` subpath. They issue
membership queries with explicit company and user filters and ledger queries with an explicit
company filter, using the caller's bearer and the configured public API key.

The result contains `companyId`, `revision` and `objects`. Revisions are exact decimal strings.
An authorized empty ledger returns revision `"0"` and an empty object array. Records are ordered by
`ledger_revision` and `position`. Each row has its stable database `id`, OCF `ocf_id`, `object_type`,
`source` (`native` or `external`), and original OCF `payload`. Read civil dates and exact decimal
strings from their OCF fields. Keep the result on the server and use the ordered payloads as input
for the point-in-time calculation in M2-T20. The calculation chooses the civil cutoff and dilution
policy. The authenticated OCF projection carries no posting timestamps, private posting identifiers,
or approval records. The pinned OCF schemas are applied at the write boundary.

The initial head query captures the latest row identity and exact total. Page queries are pinned
to that revision. Each must acknowledge `count=exact` and `timezone=UTC`, and its `Content-Range`,
status and body must cover the entire requested slice of the original total. This detects
truncation and PostgREST row caps, including on the final page. The database commits each posting
with all its positions and keeps those rows immutable. The reader checks revision and position
continuity and row and payload identities.

Apply migration `20261201002200_membership_versions.sql` before deploying this adapter. The
migration rotates legacy grant IDs. Afterward, every committed edit strictly advances `updated_at`
by at least one microsecond, even when statement times repeat or move backwards. Deleting a
grant retires its ID, and re-invitation uses a fresh ID even if the timestamp repeats. The reader
compares the membership ID and the original UTC `updated_at` string, preserving the database's
microsecond precision. [Membership versions](membership-versions.md)

Supabase Auth's final verification of the exact bearer used for the reads anchors the snapshot.
The reader requires matching unfiltered heads and exact counts before and after Auth, and an
eligible membership with the same ID, version, role and scopes on both sides. The append-only
ledger and the database's non-repeating grant identity establish that the complete revision and
its Equity read authority held at that instant. Withdrawing and restoring the same permissions
between grant checks changes the grant identity and causes the read to fail. A posting, grant
change or session revocation can follow the verified instant, including while the response is in
flight.

A recheck that finds a different head, count or still-eligible grant yields `changed`. Missing
authority yields `unauthenticated` or `forbidden`. Invalid input yields `invalid_request`, integrity
or transport failures and worker request cancellation yield `unavailable`, and the deadline
yields `timeout`. Errors carry fixed messages.

The reader allows up to 5,000 rows, 250 rows per page, 16 MiB of decoded page JSON in total, and
8 KiB per head or membership response. JSON number tokens must encode exact safe integers.
A ten-second monotonic deadline covers authentication, reads, parsing and rechecks. An abort timer
bounds pending I/O. PostgREST must allow at least 250 rows per response to read the full supported ledger
size. The adapters use the existing Supabase URL and public API key, Node.js 24, and Zod 4.6.7
(MIT). The web entry uses `server-only` 0.0.1 (MIT). The worker reuses T26's HTTPS or literal
IPv4 loopback origin validation. The application code remains AGPL-3.0-or-later. The read
requires no additional configuration or dependencies.

## Include authorized posted evidence

For T29, call `readEquityLedgerWithEvidence({ companyId, userId }, decodeProposalJsonBytes, signal)`
from the same web module. For T27, call
`createSupabaseEquityLedgerReaderWithEvidence(env, decodeProposalJsonBytes)`, then pass the verified
T26 grant and the request signal to the returned reader. The web signal is optional. Each server
caller imports `decodeProposalJsonBytes` from the Node-only `@opencharter/equity/server` subpath
and supplies it to the adapter. This uses the existing T71 bounded decoder and keeps Core independent
of the Equity engine.

The augmented snapshot also contains `postedEvidence` in ledger order, with one entry per T24
transaction, including both stakeholder change events. Each entry has `transaction_row_id`, the
immutable database row UUID, and `transaction_id`, the exact OCF ID from that validated row. The
`instrument` and `consent` fields each contain either `{ document_id, document_version_id }` or
`null`. An empty array means the snapshot contains no transactions. For T21 and T69, pass the same
snapshot's ordered objects and use its evidence entries by `transaction_id`. Preserve the document
and version IDs as a pair and handle a null instrument and a null consent as independent findings.
T69 can combine these verified posted links with the separate evidence from the pending proposal.
T21 can report the exact affected OCF ID and authorized link. Keep this data server-side and resolve
links through the existing authorized vault route. [Transaction evidence](equity-transaction-sources.md)

The reader calls the T24 RPC in pages of at most 250 unique transaction row UUIDs under the same
bearer and exact grant. Each scalar response must return the expected company, actor, grant version
and ordered row IDs, with a strict shape and complete cardinality. Each page allows at most 128 KiB
of decoded JSON and requires identity encoding. All pages share the ledger's ten-second deadline
and cancellation signal. The final Auth, grant and head checks run after evidence collection. Each
T24 page reflects the vault catalog at its own database statement snapshot. A link that leaves the
eligible catalog can be null on a later read. Any denial, malformed response, interruption or
failed page rejects the full read. This API uses the existing server dependencies and licences
listed above and requires migration `20261201002400_equity_transaction_sources.sql` for evidence.

## Carry an exact grant and revision into a web operation

Use the server-only `readBoundEquityLedger(input, signal?)` entry when a later operation needs
the exact authority for the read. Input takes one of these forms.

- `{ mode: "initial", companyId, userId }` selects the authenticated user in the current workspace.
- `{ mode: "continuation", selection }` requires every field from a previous selection. The
  expected IDs, eligible grant and revision must match the live read before any ledger pages
  are loaded. An empty ledger uses the same continuation with revision `"0"`.

The result contains `snapshot` in the ordinary read shape and `selection` with `companyId`,
`userId`, `membershipId`, `membershipUpdatedAt`, `role`, `workspaceScopes` and `revision`.
The grant comes from the exact RLS membership read, with the original timestamp and scopes.
The selection carries no session material. Treat any selection returned from a client as
untrusted input. Server code that requires an exact previous selection constructs the
`"continuation"` input itself. A continuation establishes authority afresh with the current
web session. Use the verified selection for the operation's own permission and revision checks.

`readBoundEquityLedgerWithEvidence(input, decodeProposalJsonBytes, signal?)` uses the same input
and selection contract and adds `postedEvidence` to its snapshot. Import the trusted T71 decoder
from `@opencharter/equity/server`. Both bound reads use the same limits, denial messages, and
ten-second deadline as the ordinary read. The optional signal aborts the entire read.

### Use the same bearer for an export authorization

Trusted T76 server code calls `withBoundEquityLedger(input, use, signal?)`. The callback receives
the verified `{ snapshot, selection }` and a temporary operation context with `postRpc`,
`signal` and `checkActive`. Pass the server-chosen RPC name and validated format in
`postRpc(name, { p_format })`. The helper sets the company, actor, membership ID, membership
timestamp and revision arguments from the verified selection. It uses the original bearer and
public API key in an uncached POST to the configured Supabase origin, with redirects rejected
and the same deadline signal. The callback never receives the bearer.
[Export authorization](equity-export-authorization.md)

Read and validate the complete receipt within the callback, check the deadline after parsing,
and return only the verified result. The helper re-verifies the current workspace and original
bearer, then confirms the same exact grant and head around Auth before returning that result.
A changed workspace, revoked or rotated session, changed grant or head, cancellation, or a
deadline stops release. Once the callback exits, `postRpc` cannot dispatch again. The operation
must interpret ambiguous RPC responses according to its own contract.

T31 should recheck the exact authority again at delivery if it performs additional preparation
after T76 returns. To cover preparation inside the same bounded operation, finish it in the
callback before the final check. As with the ordinary read, authority and the head can change
after the final verification. The new server entries add no configuration or dependencies and
use the existing versions and licences listed above.
