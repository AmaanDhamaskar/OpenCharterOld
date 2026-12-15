# Reading private Equity scenarios

T44 server code can import `listPrivateScenarios` and `openPrivateScenario` from
`apps/web/lib/equity/private-scenario-reader.ts`. Use the company and user UUIDs from the
authenticated workspace. Each call independently verifies the signed-in user, default company,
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
  envelope and the ledger on the server. T44 validates the entire T40 input contract for
  the saved engine version before recomputation or display.

Reopen uses the complete T80 snapshot and takes the prefix ending at the saved revision,
including every position in that revision. Later postings are excluded. Revision zero
returns an empty prefix even after postings exist. A missing or future revision fails.
The complete read uses T80's limits of 5,000 rows and 16 MiB of decoded ledger page JSON.
It verifies continuity and counts before selecting the prefix. The current head must stay
stable throughout the open operation. An open can be retried as a fresh user request after
a concurrent posting.

Both operations have a ten-second deadline across Auth, requests, parsing and rechecks.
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

## Deployment

Apply migration `20261201003000_private_scenarios.sql` and the earlier Equity migrations.
The reader uses the existing `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_ANON_KEY` configuration. It adds no dependency or configuration
entry. It reuses Node.js 24, Zod 4.6.7 (MIT), the existing `server-only` 0.0.1 marker (MIT)
and the existing strict Equity JSON decoder. The application change is licensed under
AGPL-3.0-or-later.

See [private scenario storage](private-scenarios.md) and
[the Equity ledger reader](equity-reading.md).
