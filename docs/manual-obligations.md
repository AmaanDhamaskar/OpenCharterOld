# Manual obligations

M1 stores one deadline or recurring occurrence per row in `public.obligations`. The Compliance
workspace is the authority for current rows, exact evidence and history. The database checks current
membership and scope. Admins have implicit Compliance access. Members and finance operators need an
explicit Compliance assignment. [Decision 0012](decisions/0012-manual-obligations.md)

## T21 reads and writes

Import the internal server helpers from `apps/web/lib/compliance/operations.ts`. Each call verifies
the user and default company and checks current Compliance access. Supabase uses the verified bearer
and existing RLS. All table reads are scoped by `company_id`.

| Operation | Inputs and behavior |
| --- | --- |
| `getComplianceAccess()` | Import from `apps/web/lib/compliance/access.ts`. Use its `{ companyId, userId, role }` for navigation, direct route access and capturing the company in the create action. |
| `listObligations({ status?, limit?, cursor? })` | Returns `{ items, nextCursor }` ordered by ascending `due_on, id`. Omit status for both `open` and `completed`. Page size is 1–50, with a default of 20. Pass `{ dueOn, id }` from `nextCursor` unchanged with the same filters. A null cursor ends pagination. Restart from the first page when filters change. |
| `getObligation({ obligationId })` | Returns the exact row or null for a missing or inaccessible row. |
| `getObligationOwnerChoices(displayed?)` | Returns `{ userId, label }[]`. For an edit, supply the displayed target defined below. Admins receive eligible company users through `list_company_membership_access`, paged by user ID in batches of up to 100 under the operation deadline. The helper rechecks the acting admin's own membership before returning labels. Other users receive themselves and, on an edit, the current owner if different. The save RPC checks whether an existing owner is still eligible. Use `owner_id` as an identifier and render labels as text. |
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
licences, configuration or network calls. The web helpers reuse the existing web app and Supabase
configuration and add no dependencies or licences.
