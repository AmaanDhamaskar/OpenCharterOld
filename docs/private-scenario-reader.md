# Reading private Equity scenarios

T44 server code can import `listPrivateScenarios`, `openPrivateScenario` and
`replayPrivateScenarios` from `apps/web/lib/equity/private-scenario-reader.ts`.
Use the company and user UUIDs from the authenticated workspace. Each call independently verifies the signed-in user, default company,
original bearer and exact live grant. The grant must satisfy T04's private scenario management
permission. The authenticated T102 RPCs restrict access to the user and membership ID that own
each copy. Exact membership timestamps stay in their original UTC form at microsecond precision.

## List and reopen

- Call `listPrivateScenarios({ companyId, userId }, signal?)` for the first metadata page.
  The result contains `scenarios` in ascending UUID order and `nextAfterId`. When the cursor
  is present, pass it as `afterId` in the next request. A full page has 100 entries and can
  be followed by an empty page. The metadata includes the name, ID, creation timestamp and
  exact saved ledger revision as a decimal string. Lists read the current scoped grant and
  scenario metadata without fetching the ledger.
- Call `openPrivateScenario({ companyId, userId, scenarioId }, signal?)` for one UUID.
  The result contains `scenario` with the same metadata and its versioned `envelope`,
  and `ledger` with the company ID, saved revision and ordered OCF objects. Keep both the
  envelope and the ledger on the server. Use the replay operation for validated results.

Reopen uses the complete T80 snapshot and takes the prefix ending at the saved revision,
including every position in that revision. Later postings are excluded. Revision zero
returns an empty prefix even after postings exist. A missing or future revision fails.
The complete read uses T80's limits of 5,000 rows and 16 MiB of decoded ledger page JSON.
It verifies continuity and counts before selecting the prefix. The current head must stay
stable throughout the open operation. An open can be retried as a fresh user request after
a concurrent posting.

List and reopen have a ten-second deadline across Auth, requests, parsing and rechecks.
The optional signal cancels the operation. Scenario read receipts are limited to 64 KiB
for a list and 65 KiB for an open, including its metadata. The opened envelope has a
64 KiB limit and strict version, engine identifier and JSON object framing. The database
independently limits the stored envelope to 64 KiB of JSONB text. Revisions and exact
decimal strings are preserved.

The RPCs use the verified caller bearer and the configured public API key. An audited
response requires the Data API's normal commit mode. Keep PostgREST `db-tx-end` at its
default `commit`. The read requests no transaction override and rejects rollback,
ambiguous or incomplete responses and any failed audit. An audit can commit if a later
session, grant or head recheck fails before the result is released. A failed read returns
a fixed error without retrying, following redirects or exposing upstream diagnostics.
These operations write only the audit entries defined by T102.

## Replay and compare

Call `replayPrivateScenarios({ companyId, userId, scenarioIds }, signal?)` with one exact saved
UUID or two distinct UUIDs in display order. Obtain the company and user from the authenticated
workspace. One T80 snapshot binds the full operation to the original caller bearer, company,
membership ID, microsecond version, role and scopes. T122 verifies the live default company and
exact grant before each T102 audit. After the computations, T80 rechecks the original session,
grant and head, then T122 checks the default company and grant again before disclosure.
One ten-second deadline and cancellation signal cover
the entire operation. The pair uses the same ledger row and byte limits as reopen and at most
two bounded receipts and T40 simulations.

Each entry in `scenarios` contains `metadata`, the validated T40 `envelope` for server-side
editing and the recomputed `result`. Each saved revision must exist in the checked snapshot.
Ledger inputs must name the same revision as their receipt and run against the complete ordered
prefix through that revision. Hypothetical inputs run from their explicit opening, with their
saved revision still verified. Later postings leave both openings intact. The result carries
no ledger records or session credentials. Project only the display fields the authorized
view needs and keep the full envelope and inputs on the server.

The `comparison` is null for a single copy. For two copies, it contains T40's comparison of the
two closing ownership snapshots. The first selection is `before` and the second is `after`.
Their saved revisions can differ. Use the stable holder and class IDs, the before and after
presence flags and the exact signed share and percentage-point changes returned by the engine.
The comparison requires a common opening kind, reporting share basis and available pool
identity. Use the fixed read error on any invalid version, conflicting revision, incompatible
opening, failed audit or changed authority. A failed pair returns no result. An audit may
already have committed before a subsequent check fails.

For T44 editing, use the authorized envelope as the starting point for a separate draft and
retain its original scenario ID, baseline and saved revision on the server. The replay result
establishes authority for that call. Reauthorize each subsequent operation and reopen the
exact UUID when the draft needs its historical prefix. Validate edited terms against the
same opening before showing a replay. A save or duplicate goes through separate explicit
confirmation and the [trusted save operation](scenario-save-handler.md), which checks the
current revision. If the original ledger baseline is historical, require a separately
confirmed current opening for that save. Opening or comparing a copy only writes access audits.

## Deployment

Apply the Equity migrations through T122, including `20261201003000_private_scenarios.sql`
for T102 audited access and `20261201003500` for the workspace grant check.
The reader uses the existing `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_ANON_KEY` configuration. It adds no dependency or configuration
entry. It reuses Node.js 24, Zod 4.6.7 (MIT), the existing `server-only` 0.0.1 marker (MIT)
and the existing strict Equity JSON decoder. The application change is licensed under
AGPL-3.0-or-later.

See [private scenario storage](private-scenarios.md) and
[the Equity ledger reader](equity-reading.md).
