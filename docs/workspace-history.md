# Authorized workspace history

Call the server-only `readWorkspaceHistory` from `apps/web/lib/history` with
`{ companyId, workspaceScope, cutoff, includePrivileged? }`. Pass the company from the current
workspace route. The cutoff is inclusive and accepts a UTC ISO timestamp with seconds, up to six
fractional digits and a `Z` or `+00:00` suffix. The reader normalizes the cutoff to six
fractional digits.

Every call verifies the user's Supabase session and default company. An uncached membership query
checks the exact user, company, assigned workspace and role before selecting events. Privileged
events are excluded by default for every role. An explicit `includePrivileged: true` requires
the Legal workspace and current admin or counsel authority. The event query uses the same
verified bearer and applies event RLS. A second membership query checks the grant before any
result returns, including an empty result. Both checks must see the same membership ID and UTC
`updated_at` revision at microsecond precision. A changed ID or revision makes the history
`unavailable` because a temporary loss of access can reduce the rows visible to the event query.
A grant that no longer allows the requested history returns `forbidden`.

One PostgREST GET selects the event projection for the requested company and workspace through
the cutoff. The Record selection adds company profile, directory and appointment events to
the vault events. The Compliance selection adds manual obligation events to the vault events.
Other workspaces currently have only vault events. PostgREST applies UTC and returns the rows and
their exact total in one statement snapshot. A complete response has status 200, acknowledges
both preferences and has an exact `Content-Range` covering every row from zero, or `*/0` for an
empty result. A partial response, unknown total, malformed projection or failed replay produces
`WorkspaceHistoryError` with the `unavailable` code. Invalid input, a missing or expired session
and an access denial use `invalid_request`, `unauthenticated` and `forbidden` respectively.

The bound is 500 events, 4 MiB of decoded event JSON, 8 KiB per membership response and a ten-second
I/O deadline. Set PostgREST's maximum rows per response to at least 500 to use the full event
limit. A lower server cap is detected through the exact range. The reader never paginates a
reconstruction across snapshots. The existing Supabase URL and public API key configure the reader.
It adds no dependencies or licences. The web app uses Next.js 16.4.6 and Zod 4.6.7, both MIT,
and the existing Supabase Auth and PostgREST deployment.

The result contains `companyId`, `workspaceScope`, the normalized `cutoff` and one timeline
ordered by UTC microsecond and event ID. The family results are `vault`, `companyRecord` for
Record, and `compliance` for Compliance. The last two are null outside their workspace. Historical
events retain the exact actor and source identifiers and the replayed before and after values.
[Company record replay](company-record.md#point-in-time-history) ·
[Vault replay](vault-history.md) · [Obligation replay](manual-obligations.md#obligation-history)

T22 must separately check current access before rendering any actor, owner or evidence link. For
vault sources, use the exact recorded version ID and verify the recorded document ID when present.
Verify the tenant, workspace and privilege through the current metadata reader. If access or the
exact version cannot be verified, leave the reference unlinked. Original and derived document
contents still require the audited worker read paths. [Vault metadata queries](vault-listing.md) ·
[Vault download](vault-download.md)
