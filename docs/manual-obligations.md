# Manual obligations

M1 stores one deadline or recurring occurrence per row in `public.obligations`. The Compliance
workspace is the authority for current rows, exact evidence and history. The database checks current
membership and scope. Admins have implicit Compliance access. Members and finance operators need an
explicit Compliance assignment. [Decision 0012](decisions/0012-manual-obligations.md)

## T21 reads and writes

Use the verified user's Supabase session and resolve their company through the existing session
boundary. Scope every table query by `company_id`. Select from `public.obligations` by `id` for
individual reads or by `status` and `due_on` for lists, ordering by `due_on, id`. Use the same
Compliance check for Record navigation and direct URLs. Read `owner_id` as an identifier. Admins can
use the existing `list_company_membership_access` RPC to load eligible owners. For other users,
offer self-assignment and retention of the existing eligible owner. Membership labels still follow
M0 access rules.

| Operation | Inputs and behavior |
| --- | --- |
| `save_obligation` | Pass `p_company_id`, `p_title`, `p_kind`, `p_due_on`, `p_owner_id`, `p_rule_reference`, `p_source_citation`, `p_last_reviewed_on` and, for recurring duties, `p_cadence`. For an edit, add `p_id` and `p_expected_revision` from the current row. A save with identical fields preserves the revision and event history. |
| `close_obligation` | Pass `p_company_id`, `p_id`, `p_expected_revision`, `p_evidence_document_id` and `p_evidence_document_version_id`. Select an exact version of a nonprivileged Compliance document from the same company. Closing preserves the recorded owner, including after their membership has ended. |

`kind` is `deadline` or `recurring`. A deadline has a null cadence. A recurring occurrence needs a
`daily`, `weekly`, `monthly`, `quarterly` or `yearly` cadence. Enter each additional tracked
occurrence as a separate row. The date inputs are civil Gregorian dates in `YYYY-MM-DD` format with
four-digit years from 0001 through 9999. They carry no time zone. The title and rule reference each
allow 1–200 Unicode code points and the citation allows 1–1,000. All three require non-whitespace
text on a single line and reject control characters. Render them as plain text. Display the rule
reference, citation and last-reviewed date as manually entered. Treat the citation as text.

Both calls return the stored row as JSON, including the current `revision` and UTC timestamps.
Revisions start at 1 and increase on each recorded edit or closure. `status` moves from `open` to
`completed` via the close RPC. Completed rows and their evidence are immutable. Compute overdue
labels from the open status and the civil due date in the relevant display time zone. An invalid
form returns SQLSTATE `22023`. An authority or owner failure returns `42501`. A stale, missing or
completed row returns `P0002`, as does an unavailable or ineligible evidence version. Refresh the
row before offering a retry after a conflict. Validate inputs at the web boundary and map SQLSTATE
and the fixed messages to safe UI feedback. Keep payloads and raw database diagnostics out of logs.

For evidence pickers and link resolution, query both the document and version in the selected
company under the caller's session. Use the row's `evidence_document_id` and
`evidence_document_version_id` for navigation. The audited worker path serves original content.

## T22 event history

Read `public.events` under the same user session with explicit company and `compliance` filters.
The events use `compliance.obligation.created`, `compliance.obligation.updated` and
`compliance.obligation.completed`. The payload has `record_type: "obligation"`, `record_id`,
`before`, `after` and `source`. `before` is null on creation. State contains the editable fields,
status, source type, evidence IDs, completion fields and revision. The event columns hold tenant,
actor (`created_by`) and UTC occurrence time (`created_at`). Sort by `created_at, id` for a stable
company timeline. Per-obligation updates advance time at microsecond precision and have contiguous
revisions. The `after` state at the last event on or before a cutoff is the occurrence at that
instant.

`source` is null until completion. The completion event supplies `document_id` and
`document_version_id`. The tenant-qualified version reference retains the exact version and the
write checks the linked document's immutable Compliance scope and privilege. Source links use the
current caller's access and exact version. A later version on the same document preserves the
original event and evidence reference. Removing an actor's access prevents current and historical
reads by that actor while retaining the actor and owner identifiers in authorized history.

## Future record types

Add dedicated tenant-qualified references or typed link tables with foreign keys to the authoritative
transaction, approval and envelope tables as each arrives. Every link operation must authorize both
ends. Keep each record's access boundary when reading the link or adding it to an event. Agent
operations require the approved execution path and a fresh authority check when introduced.

Migration `20261201001700` uses the existing PostgreSQL 17 and Supabase setup. It adds no dependencies,
licences, configuration or network calls.
