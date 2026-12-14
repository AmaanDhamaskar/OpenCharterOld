# Reading the Equity ledger

Server code calls `readEquityLedger({ companyId, userId })` from
`apps/web/lib/equity/ledger-read.ts`. Pass the company and user IDs from the authenticated
workspace context. The reader verifies the Supabase caller and default company independently and
checks the caller's current membership for that company. Admins have Equity read access by default.
Members, counsel and finance need the Equity assignment. The caller bearer is used for every
PostgREST request under row-level security. Reads are uncached and redirects are rejected.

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
continuity, row and payload identities, and the same unfiltered head and count again before release.
The same verified bearer and membership ID, microsecond `updated_at`, role and scopes must still
be current. After the final PostgREST checks, Supabase Auth verifies the exact bearer used for
the reads. A replaced grant or concurrent posting yields `changed`. Missing authority yields
`unauthenticated` or `forbidden`. Invalid input yields `invalid_request`, integrity or transport
failures yield `unavailable`, and the deadline yields `timeout`. Errors carry fixed messages.

The reader allows up to 5,000 rows, 250 rows per page, 16 MiB of decoded page JSON in total, and
8 KiB per head or membership response. JSON number tokens must encode exact safe integers.
A ten-second monotonic deadline covers authentication, reads, parsing and rechecks. An abort timer
bounds pending I/O. PostgREST must allow at least 250 rows per response to read the full supported ledger
size. The adapter uses the existing Supabase URL and public API key, Node.js 24, Zod 4.6.7 (MIT),
and `server-only` 0.0.1 (MIT). No configuration variables, dependencies or licences are added.
