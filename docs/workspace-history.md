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

## Links for a selected event

T22 calls `resolveWorkspaceHistorySources(history, { companyId, userId, workspaceScope, eventId },
signal?)` from `apps/web/lib/history/sources.ts` only when the user explicitly selects an event.
Pass the history result and verified user from the current server action's authenticated read.
Accept only the selected event ID from the browser and verify that it belongs to the authorized
timeline. Keep the history result and source references on the server. Loading the timeline,
choosing a cutoff, prefetching and rendering unselected events require no source resolution or
audited review reads. Recheck current authority separately for actor and owner links.

The helper checks the selected event's recorded source, its Record charter and bylaws versions in
both snapshots, and any vault catalog versions in its before and after states. The recorded source
also covers appointments and Compliance completion evidence. Repeated versions share one lookup
and retain any recorded parent. T41 checks the expected current user and company and reads the
exact version under RLS in the selected workspace. Its parent and privilege must agree with the
history. A newer head leaves the recorded version eligible. Missing, denied or conflicting sources
have no link. Results contain only `{ versionId, href, citation? }`, with `href` built by the T55
version path helper. The version ID associates a verified path with a displayed reference.
Compare UUIDs in canonical lowercase and preserve the recorded spelling in the display.

For a selected term decision, T63 makes an audited review read for page 1 of the exact version.
That response carries all proposals and decisions. The recorded decision ID, proposal index,
action, reviewer and UTC instant must match. The optional `citation` carries only its original
page and half-open UTF-16 offsets `{ page, start, end }`. When T72 returns this verified citation
for the selected event, build the T17 link with
`vaultReviewPath(workspaceScope, { documentId, versionId }, citation.page, decisionId)`.
Take the document and version IDs from that event's verified source and the decision ID from its
`payload.record_id`. Disable link prefetch. The destination reauthorizes the exact version and
matches the decision and source span to its audited page read before highlighting. The link carries
no offsets or evidence text. [Vault metadata queries](vault-listing.md) ·
[Review navigation](term-review-wire.md#exact-version-review)

Each selection makes up to five exact metadata lookups and, for a verified decision source,
one audited review call with its own T63 metadata recheck. A ten-second deadline covers source
resolution, including both readers, and caller cancellation also leaves links unavailable. Reads
are uncached. This internal server API uses the existing Node.js 24 runtime, Zod 4.6.7 (MIT) and
`server-only` 0.0.1 (MIT). It adds no configuration, dependencies or licences.

## Workspace timelines

Open the timeline from Company record or a workspace header. The route is
`/[workspace]/timeline`. It starts at the current UTC instant. Enter a calendar date to include
the whole UTC day, or enter a UTC timestamp with seconds and up to six fractional digits for
an exact cutoff. The page shows the reconstructed state and its changes through that inclusive
cutoff. Each change and its selected details show the affected record's identifier from the
event. Match it to the corresponding record or version in the snapshot at the cutoff.
Actor and owner identifiers are shown as text. Privileged Legal history is excluded
unless an admin or counsel checks **Include privileged events** and applies the cutoff.

**View change** submits the event ID in a server action. The action reloads the authorized
history at the displayed cutoff and checks that the event is still in the timeline before
resolving its sources. The server-only `withWorkspaceHistory` helper gets a fresh session and
rechecks the same user, company, workspace, requested privilege and membership ID and revision
after the selection finishes. That check has its own ten-second deadline and withholds all
selected details if access changed. The timeline and snapshot show version identifiers without
retrieving source content. Selected changes show verified links to recorded vault versions or the exact
page and decision. A link that can no longer be verified is replaced by an unavailable
message. The destination performs its own authorization. The timeline uses the existing
Next.js 16.4.6, React 19.3.1 and Zod 4.6.7 dependencies under the MIT licence.
