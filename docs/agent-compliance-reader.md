# Interactive Compliance obligation reader

T36 can import `createComplianceReader(env)` from
`apps/worker/src/agent/readers/compliance/index.ts`. It reads current manual
obligations using the original interactive actor's bearer and the existing
Compliance row-level security policy. The adapter uses the configured Supabase
origin and public key. It returns null for invalid configuration. HTTPS is
required outside the disposable loopback fixture environment.
[Manual obligations](manual-obligations.md)

## Bind the read

- Pass the original trusted run binding and run ID as an `AgentJournalSession`,
  plus the original Auth session ID and a T02-issued grant matching the exact
  company, actor, membership ID and six-digit membership version, workspace,
  and task. Reconstruct grants from verified live authority. On restart, any
  supplied bearer must still belong to the original Auth session. Keep it in
  memory only and end the run if the original session is unavailable.
- Supply the selection from the verified interaction. `{ kind: "list" }`
  covers both statuses and accepts a trusted `status` filter. An exact
  selection holds `{ kind: "exact", obligationId, revision, status }` from the
  authorized UI or worker context. A `compliance_close` run can read only an
  exact open selection. The model tool's input stays empty.
- Pass the run's abort signal. Each operation has a ten-second deadline and
  returns a fixed result on failure. The reader verifies the bearer with Auth
  and uses `read_agent_run` under the same bearer before reading and before
  releasing facts. The RPC rechecks the current session, original grant and run
  binding. The reader requires a queued or running run.
  [T02 permissions](agent-grants.md) · [Run authority](agent-run-authority.md)

## Use the result

A verified response includes up to 24 facts in ascending civil due date and
obligation ID order. Each page in both passes must acknowledge the requested
exact count with `Preference-Applied: count=exact` and report a consistent
filtered count and range, including when PostgREST applies a smaller server
page cap. A second bounded pass verifies the same selected rows, revisions,
statuses and total. If the filtered count exceeds 24, coverage is partial.
Describe that gap before using the facts. Complete coverage describes the
selected manual record. An empty complete list means zero matching manual
records.

Missing exact selections, changed snapshots, unverifiable pages, denied
authority, cancellation and timeout return a gap with no facts. Refresh the
trusted selection before retrying a stale exact revision. These reads check
current snapshots through separate requests. Reauthorize and recheck the
selected revision if a later step opens a record or relies on its currency.

Each citation binds the company, obligation ID and revision. Resolve navigation
under current Compliance authority and check the cited revision. The stored
title, rule reference and source citation are untrusted plain text. Use them as
recorded evidence alongside the stored civil last-reviewed date. The source
citation is a manual field and conveys no authority to follow a URL or issue a
tool call. To open completion evidence, use the separate authorized vault path
and audited content access. This reader supplies obligation facts and keeps
document identifiers, content, and database and Auth diagnostics private.
[Manual evidence links](manual-obligations.md)

The reader uses `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
It adds no configuration, dependency, migration or model calls. The existing
Zod dependency uses MIT. OpenCharter code uses AGPL-3.0-or-later.

## Disposable gateway verification

The hosted `verify` workflow runs this check through `pnpm test:e2e:auth`.
The launcher signs in a fictional finance user and creates a real interactive
run in its disposable Supabase project. The worker composition uses that
actor's session and public key for every read. The check verifies both passes
and the gateway's exact count acknowledgements over an ordered page boundary,
including a due-date tie, an empty filter and a partial result capped at 24
facts. An exact selection matches the current revision and manually recorded
source. A stale revision returns a gap. The actor's direct Data API query for
the foreign company returns no rows under RLS.

The completed fixture has an exact vault evidence version. Its obligation
citation contains only the company, obligation and revision. A test-only
loopback relay forwards the gateway responses and removes the fixture's
Compliance scope after both successful passes and before the final run
authority request. The gateway denies that request and the reader releases
no facts. The relay checks gateway status and count metadata in memory.
The launcher reports fixed diagnostics without session or record data.

This check uses the existing loopback stack and Auth configuration. It adds
no deployment setting, migration, dependency or live model call. Keep the
deployment gateway's exact count acknowledgement and content range behavior
compatible with the reader before enabling it.
