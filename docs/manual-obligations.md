# Manual obligations

M1 stores one deadline or recurring occurrence per row in `public.obligations`. The Compliance
workspace is the authority for current rows, exact evidence and history. The database checks current
membership and scope. Admins have implicit Compliance access. Members and finance operators need an
explicit Compliance assignment. [Decision 0012](decisions/0012-manual-obligations.md)

## Compliance workspace

Open `/compliance` to see obligations. Finance users find the list under Filing tracker. Use All,
Open or Completed to filter the list, or add an obligation at `/compliance/obligations/new`. Each
obligation has a detail page at `/compliance/obligations/<id>`. Open rows can be edited or completed
from that page. Dates and editable text stay out of the address bar, including when paging through
the list. The Record page links to Compliance after checking current access.

An invalid submission keeps the entered values and displays correction guidance beside each
affected field. Focus moves to the first field to correct. The title and rule reference each
allow 200 Unicode scalar values. The source citation allows 1,000.

Completion records one exact evidence version. The picker and completed record display the
document ID alongside its title to distinguish documents with the same name. Follow the evidence
link to see that exact vault version. A conflict requires a fresh read before another submission.

T22 can use `/compliance/timeline` for history and link back to `/compliance` or to the relevant
`/compliance/obligations/<id>` detail. History evidence links should keep using exact scoped vault
version paths. This UI adds no dependency or deployment configuration.

## T21 reads and writes

Import the internal server helpers from `apps/web/lib/compliance/operations.ts`. Each call verifies
the user and default company and checks current Compliance access. Supabase uses the verified bearer
and existing RLS. All table reads are scoped by `company_id`.

| Operation | Inputs and behavior |
| --- | --- |
| `getComplianceAccess()` | Import from `apps/web/lib/compliance/access.ts`. Use its `{ companyId, userId, role }` for navigation, direct route access and capturing the company in the create action. |
| `listObligations({ status?, limit?, cursor? })` | Returns `{ items, nextCursor }` ordered by ascending `due_on, id`. Omit status for both `open` and `completed`. Page size is 1–50, with a default of 20. Pass `{ dueOn, id }` from `nextCursor` unchanged with the same filters. A null cursor ends pagination. Restart from the first page when filters change. |
| `getObligation({ obligationId })` | Returns the exact row or null for a missing or inaccessible row. |
| `getObligationOwnerChoices(displayed?)` | Returns `{ userId, label }[]`. Supply `{ companyId }` for the displayed company or the full displayed target for an edit. Admins receive eligible company users through `list_company_membership_access`, paged by user ID in batches of up to 100 under the operation deadline. The helper rechecks the acting admin's own membership before returning labels. Other users receive themselves and, on an edit, the current owner if different. The save RPC checks whether an existing owner is still eligible. Use `owner_id` as an identifier and render labels as text. |
| `saveObligation(displayed, fields)` | Pass the captured `{ companyId }` for creation or `{ companyId, obligationId, revision }` for edits. The fields are `title`, `kind`, `cadence`, `due_on`, `owner_id`, `rule_reference`, `source_citation` and `last_reviewed_on`. A save with identical fields preserves the revision and event history. |
| `closeObligation(displayed, { documentId, versionId })` | Pass the captured `{ companyId, obligationId, revision }`. Submit an exact version of a nonprivileged Compliance document in the same company. Closing preserves the recorded owner, including after their membership has ended. |
| `resolveObligationEvidence({ obligationId })` | Reads the obligation and resolves its recorded evidence under the current user's session. Returns `{ documentId, versionId, title, versionNumber }` or null when the row or evidence is unavailable or the row is open. Use both IDs for navigation. |

Define each action inside the Server Component that renders the form. For creation, capture
`{ companyId: access.companyId }` from `getComplianceAccess()`. For editing and closing, capture
the company, obligation ID and revision from the authorized `getObligation()` row used to render
the form. The action's only argument is `FormData`, which supplies editable fields for saves and
the selected document and version IDs for closure. Pass the captured target unchanged to the
helper. [Vault server action pattern](vault-actions.md#save-metadata-from-a-server-action)

```ts
const displayed: ObligationTarget = {
  companyId: obligation.company_id,
  obligationId: obligation.id,
  revision: obligation.revision,
};

async function save(formData: FormData) {
  "use server";
  return saveObligation(displayed, {
    title: formData.get("title"),
    kind: formData.get("kind"),
    cadence: formData.get("cadence") || null,
    due_on: formData.get("due_on"),
    owner_id: formData.get("owner_id"),
    rule_reference: formData.get("rule_reference"),
    source_citation: formData.get("source_citation"),
    last_reviewed_on: formData.get("last_reviewed_on"),
  });
}

async function close(formData: FormData) {
  "use server";
  return closeObligation(displayed, {
    documentId: formData.get("documentId"),
    versionId: formData.get("versionId"),
  });
}
```

The write helper checks the exact displayed revision and passes it to the RPC, which locks and
rechecks the row and caller in the same transaction as the event. When presenting a conflict,
refresh the row and require a new submission.

`kind` is `deadline` or `recurring`. A deadline has a null cadence. A recurring occurrence needs a
`daily`, `weekly`, `monthly`, `quarterly` or `yearly` cadence. Enter each additional tracked
occurrence as a separate row. The date inputs are civil Gregorian dates in `YYYY-MM-DD` format with
four-digit years from 0001 through 9999. They carry no time zone. The title and rule reference each
allow 1–200 Unicode code points and the citation allows 1–1,000. All three require non-whitespace
text on a single line and reject control characters. Render them as plain text. Display the rule
reference, citation and last-reviewed date as manually entered. Treat the citation as text.

Both writes return a validated receipt containing the stored row. All PostgREST requests for these
operations request UTC. Returned timestamps are UTC strings with six fractional digits. Preserve
those digits when comparing or passing timestamps. Revisions start at 1 and increase on each recorded
edit or closure. Completed rows and their evidence are immutable. Compute overdue labels from the
open status and the civil due date in the relevant display time zone.

Handle `ObligationError` from `apps/web/lib/compliance/access.ts` by its `code`. `unauthenticated`
and `forbidden` cover current user and access checks. `invalid_request` covers invalid input and
RPC SQLSTATE `22023`. `owner_unavailable` covers ineligible or disallowed assignments. `not_found`
covers a displayed company that no longer matches the current company. `conflict` covers a stale,
missing or completed edit target. `evidence_unavailable` covers an unavailable or ineligible
document and version pair. `unavailable` covers unexpected service or receipt failures. Use the
safe message for feedback and keep form payloads and database diagnostics out of logs.

Use the vault metadata readers with `workspaceScope: "compliance"` to populate the evidence picker.
The close and link helpers verify the exact document and version under that scope. The audited
worker path serves original content. [Vault metadata queries](vault-listing.md)

## Obligation history

Use `replayObligationHistory({ companyId, cutoff, events })` from the internal
`apps/web/lib/compliance/history.ts` module. Pass a UTC cutoff with seconds and up to six
fractional digits. The helper returns `{ companyId, cutoff, timeline, obligations }`, with UTC
timestamps normalized to six fractional digits. The timeline orders events by UTC instant and
event ID. Each `{ id, state }` in `obligations` holds the last `after` state at or before the
inclusive cutoff, in order of creation. Due dates and last-reviewed dates remain civil dates.

The exact projection from `public.events` is `id, company_id, kind, workspace_scope, privileged,
created_at, created_by, payload`. Use `obligationHistoryEventKinds` for the three obligation event
kinds. The payload contains `record_type: "obligation"`, `record_id`, `before`, `after` and `source`.
Creation has a null `before` and an open state at revision 1. Each edit advances the UTC instant
and revision and changes at least one editable field. Completion preserves the editable fields
and ends the chain. Its `source` holds `document_id` and `document_version_id` and matches the
closing evidence in `after`. Its actor and instant match the completion fields. The helper
validates every supplied event and transition, including events after the cutoff, and throws a
generic error on invalid history.

T58 must read using the verified user's session and current Compliance authority. Filter by
explicit company, `compliance` scope, `privileged = false`, the three obligation kinds and the
inclusive UTC cutoff. Request UTC and check that the bounded response and its exact total come
from the same snapshot. Match the returned row count to that total to detect omissions from the
query response, including a missing tail or an entire occurrence. Replay detects gaps in a
supplied chain. Report history as unavailable if the total is unknown, the counts differ or replay
fails.

T22 checks current access to the exact `document_id` and `document_version_id` before exposing a
source link. Follow the vault access checks for the tenant, Compliance scope and nonprivileged
version, and keep original content on the audited worker path. The tenant-qualified version
reference and immutable document scope and privilege preserve the recorded evidence when a later
version is added. Authorized history retains actor and owner IDs after revocation. Apply current
access checks when resolving any labels or links. [Vault metadata queries](vault-listing.md)

## Future record types

Add dedicated tenant-qualified references or typed link tables with foreign keys to the authoritative
transaction, approval and envelope tables as each arrives. Every link operation must authorize both
ends. Keep each record's access boundary when reading the link or adding it to an event. Agent
operations require the approved execution path and a fresh authority check when introduced.

Migration `20261201001700` uses the existing PostgreSQL 17 and Supabase setup. The web helpers use
the existing app configuration and schemas, including Zod 4.6.7 (MIT). This replay adds an internal
API and requires no configuration, network calls or dependencies.
