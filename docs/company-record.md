# Company record domain API

`@opencharter/core` exports the schemas used by company profile and directory consumers. The input
schemas describe complete editable values. Supply `null` to clear a nullable field. Parse submitted
values before combining them with the company ID and actor from the verified session and the record
ID from the authorized operation. Use the stored schemas to parse explicit database projections.

| Record | Editable schema and type | Stored schema and type |
| --- | --- | --- |
| Company profile | `companyProfileInputSchema`, `CompanyProfileInput` | `companyProfileSchema`, `CompanyProfile` |
| Person | `personInputSchema`, `PersonInput` | `personSchema`, `Person` |
| Organization | `organizationInputSchema`, `OrganizationInput` | `organizationSchema`, `Organization` |
| Director or officer term | `roleHeldInputSchema`, `RoleHeldInput` | `roleHeldSchema`, `RoleHeld` |

## Profile and directory

- The profile uses `company_id` as its key, with one row per `companies.id`. Read the company name
  from `companies.name`. A profile contains `jurisdiction`, `formation_date`, and three nullable
  references for `registered_agent`, `charter_document_version_id` and `bylaws_document_version_id`.
- `jurisdictionSchema` accepts uppercase ISO-style country and subdivision codes such as `US` and
  `US-DE`. It validates the shape. Resolve supported jurisdictions in the consuming rule pack or UI.
  `civilDateSchema` accepts real Gregorian dates in `YYYY-MM-DD` for years `0001` through `9999`.
  Store these in PostgreSQL `date` and keep the civil date when formatting it for display.
- `registeredAgentReferenceSchema` uses `{ kind, id }`, where `kind` is `person` or `organization`.
  Resolve the corresponding same-company directory entry. Resolve charter and bylaws by immutable,
  same-company vault version UUID and check access before showing a link.
- Person and organization records contain `name`. The editable parser trims the name, collapses
  whitespace and applies Unicode NFC while preserving case and punctuation. It accepts up to 1,024
  UTF-16 code units before normalization. Stored names must already be canonical and contain 1 to
  200 Unicode code points. The appointment `title` follows the same rules. Keep contact details and
  other personal fields outside this projection.
- A `RoleHeld` belongs to a directory person via `person_id` and describes one `director` or
  `officer` appointment. Store `starts_on` and `ends_on` as civil dates. `ends_on` is the last day of
  the appointment and can be the start date for a one-day term. Use `null` for an open term. Keep
  later terms in separate rows so earlier appointments remain available.
- Each stored projection contains `company_id`, `created_at`, `updated_at` and nullable `created_by`.
  People, organizations and appointments also carry their own `id`. These internal identifiers use
  PostgreSQL UUID syntax. The time fields are UTC ISO strings with `Z` or `+00:00` and up to six
  fractional digits. Use tenant-qualified integrity checks and RLS to enforce reference ownership
  and caller access in SQL. Validation in core checks the payload shape.
- `stockClassReferenceSchema` and `StockClassReference` describe the read-side `{ stock_class_id }`
  projection. The value is the opaque `id` from an authoritative OCF stock-class object. M1 can
  show an empty collection until M2 supplies those objects. Resolve type, ownership and authorized
  share counts against OCF storage when available.

## Directory persistence

T10 links people and organizations by the composite `(company_id, id)` primary keys in
`public.people` and `public.organizations`. Resolve a registered agent's `kind` to its table, and
qualify the lookup by tenant. Appointments also reference people by `(company_id, id)`.

T19 reads `id, company_id, name, created_at, updated_at, created_by` from the corresponding table
using the caller's authenticated session and an explicit `company_id` filter. Parse each row with
`personSchema` or `organizationSchema`. Both tables and their history require current Record access.
This includes admins and members with the Record scope.

Use the verified session's company ID and parse the editable body with `personInputSchema` or
`organizationInputSchema` before calling the RPC. The database resolves the actor from the session
and checks current Record access under the same company lock used by membership changes.

| RPC | Named arguments | Returned row |
| --- | --- | --- |
| `save_person` | `p_company_id: string`, `p_name: string`, `p_id?: string`, `p_expected_updated_at?: string` | `Person` |
| `save_organization` | `p_company_id: string`, `p_name: string`, `p_id?: string`, `p_expected_updated_at?: string` | `Organization` |

Create by omitting `p_id` and `p_expected_updated_at`. To edit, supply the selected ID and its exact
`updated_at` string, including any microseconds. Keep that string through the round trip to avoid
losing precision. SQLSTATE `P0002` means the entry is unavailable or the version has changed.
Reload the entry before retrying. When the canonical name is unchanged, the existing row, version
and history are preserved. The row's `created_by` identifies its creator. Read the latest event to
identify the editor.

Canonical names are unique per company and directory kind, with case and punctuation preserved.
The name conflict returns SQLSTATE `23505` and the fixed message `Directory name already exists`
with empty `DETAIL` and `HINT` fields. Both create and rename use the same diagnostic. Reuse an entry
if it represents the same identity. For separate identities with identical names, use accurate,
distinguishable names when available. The name alone cannot establish identity. A rejected save
changes neither the directory nor its history.

Before normalization, the directory RPCs reject characters unassigned in PostgreSQL 17's Unicode
15.1 repertoire with SQLSTATE `22023`. This keeps stored names and event payloads compatible with
the domain schemas when Node uses a newer Unicode version.

### Directory logging

Bind RPC arguments as parameters so statements in PostgreSQL error logs contain placeholders for
directory names. Use `log_statement = none`, `log_parameter_max_length = 0` and
`log_parameter_max_length_on_error = 0` to keep argument values out of PostgreSQL logs. If the
gateway, database extensions or application emit request diagnostics, keep request bodies, raw SQL
arguments and directory names out of those logs and traces as well.

Run `bash scripts/db/directory_conflict_logs.sh` to verify both RPCs against the existing local
Supabase PostgreSQL `17.12.0.006` Docker image. The command starts a fresh database without network
access, uses synthetic fixtures and checks server errors at default verbosity. It reports the check
result and removes the disposable database and its logs. The migration adds no dependency.

## Profile persistence

Read `company_id, jurisdiction, formation_date, registered_agent, charter_document_version_id,
bylaws_document_version_id, created_at, updated_at, created_by` from `public.company_profiles`
with the verified session and an explicit `company_id` filter. Parse the row with `companyProfileSchema`.
The read grant covers this projection. An authorized company can have zero or one profile. A profile
and its events require current Record access and follow the same tenant boundary as the directory.

Parse the full editable body with `companyProfileInputSchema`, then call `save_company_profile`
with the verified session's company. The RPC returns a JSON object that uses `companyProfileSchema`.

| Named argument | Value |
| --- | --- |
| `p_company_id` | Required company UUID from the session |
| `p_jurisdiction` | Required jurisdiction code |
| `p_formation_date` | Required civil date in `YYYY-MM-DD` |
| `p_registered_agent_kind`, `p_registered_agent_id` | `registered_agent.kind` and `.id`, or both null to clear |
| `p_charter_document_version_id`, `p_bylaws_document_version_id` | Exact immutable vault version UUIDs, or null to clear either field |
| `p_expected_updated_at` | Omit for creation. For an edit, supply the selected profile's exact UTC `updated_at` string with its fractional seconds |
| `p_source_document_version_id` | Optional evidence version for this edit. Omit for a manual edit without evidence |

Omitted nullable profile fields default to null. An identical edit preserves the existing row and
timestamp. The database resolves the actor from `auth.uid()` and checks current Record access under
the membership lock. `created_by` identifies the creator. Use event `created_by` for edit actors.
SQLSTATE `P0002` with `Company profile unavailable or changed` means the profile version could not
be saved. Reload before retrying. A missing or ineligible document version also returns `P0002`, with
`Record document version unavailable`. A missing or wrong-kind registered agent returns `23503`.

Charter, bylaws and event evidence must be nonprivileged versions of Record-scope vault documents in
the same company. These links remain available to current Record readers because the version and
the document's tenant, scope and privilege are immutable. Use the version metadata to resolve the
document ID. Evidence is independent of the charter and bylaws fields and can refer to an older
version even after a newer head is uploaded.

## Appointment persistence

Read `id, company_id, person_id, kind, title, starts_on, ends_on, created_at, updated_at, created_by`
from `public.roles_held` with the caller's verified session and an explicit `company_id` filter.
Parse each row with `roleHeldSchema`. Look up the person's name from `public.people` using both
`company_id` and `person_id`. Each appointment has its own ID. Create a new row for a later term
and edit the existing row to close or correct a term. A term covers date `d` when
`starts_on <= d` and either `ends_on` is null or `d <= ends_on`. A person may hold multiple roles at once.

Parse the full editable body with `roleHeldInputSchema`, then call `save_role_held` with the verified
session's company. The RPC returns a JSON object that uses `roleHeldSchema`.

| Named argument | Value |
| --- | --- |
| `p_company_id` | Required company UUID from the session |
| `p_person_id` | Required same-company directory person UUID |
| `p_kind`, `p_title` | Required role kind and title |
| `p_starts_on`, `p_ends_on` | Required start date and optional inclusive end date in `YYYY-MM-DD`. End defaults to null |
| `p_id`, `p_expected_updated_at` | Omit both to create. Supply the selected appointment UUID and its exact UTC `updated_at` string for an edit |
| `p_source_document_version_id` | Optional exact evidence version UUID for this change |

Admins and members with current Record scope can read and save appointments. The RPC derives the
actor from `auth.uid()` and holds the directory membership lock through commit. The row's
`created_by` identifies its creator. SQLSTATE `P0002` with `Role appointment unavailable or changed`
means the edit target is unavailable or its timestamp differs. Reload before retrying. A person
reference outside the tenant or to a missing person returns `23503`.

Titles use the same normalization and Unicode repertoire as directory names. Appointments can use
dates in Gregorian years `0001` through `9999`, including one-day and open-ended terms. An identical
edit without evidence preserves the row and timestamp. When evidence is supplied, the database
validates the version even on an identical edit, appends an event and advances `updated_at` under
the same edit token. Evidence must reference an immutable version of a nonprivileged same-company
Record document. A missing or ineligible version returns `P0002` with
`Record document version unavailable`.

## Server operations for the Record workspace

T19 can import these server-only helpers from `apps/web/lib/record/operations.ts`. Each operation
uses the authenticated session's default company and checks current Record access. Use the company
ID from the server-rendered workspace. An admin or a member with Record scope can use these
operations. Reads and writes request UTC from PostgREST and preserve the returned timestamp text.

| Helper | Input and result |
| --- | --- |
| `getCompanyProfile` | `{ companyId }` returns the profile or `null` for an absent profile. |
| `listAppointments` | `{ companyId, period, asOf?, cursor?, limit? }` returns `{ items, nextCursor }`. |
| `getAppointment` | `{ companyId, appointmentId }` returns the exact appointment or `null` if unavailable. |
| `resolveRecordDirectoryEntry` | `{ companyId, kind, id }` returns the exact person or organization or `null` if unavailable. |
| `resolveRecordSource` | `{ companyId, versionId, documentId? }` returns `{ documentId, versionId, title, versionNumber }` or `null` if the caller cannot resolve that exact version. |
| `saveCompanyProfile` | `({ companyId, updatedAt }, submitted, evidenceVersionId?)` returns the saved profile. |
| `saveAppointment` | `({ companyId, appointment }, submitted, evidenceVersionId?)` returns the saved appointment. |

Use `period: "all"` to include every appointment, including scheduled terms. Use `"current"` or
`"historical"` with an explicit civil date in `asOf`. A term is current through its inclusive end
date and historical on later days. Pages are ordered by `starts_on` and ID, both descending.
The page size defaults to 25 and accepts 1 to 50. Continue with the returned `{ startsOn, id }`
cursor and the same period and date. A `null` cursor marks the last page. A 50-item page uses one
extra row to determine whether another page exists. Configure PostgREST to allow at least 51 rows
per response. [PostgREST row limit](vault-listing.md)

Resolve appointment people and registered agents by ID in the corresponding directory kind. For
charter and bylaws, supply the profile's version ID. When evidence includes both IDs, supply both
to the source helper. Build the vault link from the returned document and version IDs, including
when the version predates the current head. Use titles only as display text. Recheck availability
when a user follows a link.

Define an inline `"use server"` action in the Server Component that renders the editor. Capture
the save target from the authorized render. For a profile edit, capture `{ companyId, updatedAt }`.
For an appointment edit, capture `{ companyId, appointment: { id, updatedAt } }`. Use the exact
displayed `updated_at` string for `updatedAt`, including fractional digits. To create a profile,
capture `updatedAt: null`. To create an appointment, capture `appointment: null`. The action uses
the captured target throughout submission and reads `FormData` only for the editable schema fields
and optional evidence version UUID. Pass these as `submitted` and `evidenceVersionId`,
respectively. [Server action closure pattern](vault-actions.md#save-metadata-from-a-server-action)

The RPC checks references and the displayed revision in the write transaction. A conflict requires
reloading the record for review before a new save.

`RecordOperationError.code` is one of `invalid_request`, `unauthenticated`, `forbidden`,
`conflict`, `directory_reference_unavailable`, `source_unavailable` or `unavailable`. The messages
are fixed and can be used in the workspace. A missing exact lookup returns `null` after successful
authorization. Invalid projections and unexpected failures throw `unavailable`. Keep names and
titles out of query parameters and raw database diagnostics out of UI messages and logs.

The helpers reuse `@supabase/supabase-js` 2.120.0 (MIT), Zod 4.6.7 (MIT) and `server-only` 0.0.1
(MIT) already installed by the web app. They require no additional runtime configuration.

## Company profile in the web app

Open `/record` to see company facts and reach the shared directory, leadership history and vault.
Use `/record?mode=edit` to set up or edit the company profile. The displayed company name comes
from the tenant's existing company row. Select a registered agent from People or Organizations
and open their exact directory entry from the profile.

Choose a Record vault document and its exact version for each of the charter and bylaws. Same-title
choices show the folder, date added and full document ID. Browsing choices keeps the current link in
place until you select a version or clear the reference. Optional evidence attaches an exact version
to the change event. The server saves through the existing Record RPC with the revision captured
when the form opened. Reloading after a conflict opens the current profile for a fresh edit.

Authorized shares by class remain pending until M2 supplies the authoritative OCF stock classes.
The profile uses the existing Record and vault APIs and requires no new configuration, dependencies
or licenses.

## Leadership history in the web app

The Record directory links to `/record/appointments`. The list includes active, prior and
scheduled officer and director terms, ordered by start date and ID. The status uses today's UTC
civil date, and an appointment remains current through its last day. The list includes exact
directory links and uses `after` for its pagination cursor. Add, edit and end open a form with
the corresponding `mode`. Edit and end take an appointment `id` in the route. The server captures
the authorized company, appointment and displayed revision when opening the form.

The person picker goes through the Record directory a page at a time. For optional evidence,
choose a Record vault document and its exact version. The document choices and selected version
link show the title, folder, date added and full document ID so even identical metadata identifies
distinct sources. Use the selected version link to review it before saving. Evidence remains on the
change event so later edits preserve earlier sources.
The route uses the existing directory, Record and vault operations. It requires no new
configuration, dependency versions or licenses.

## Audit payload

`recordEventPayloadSchema` and `RecordEventPayload` describe the domain value stored in
`events.payload`. Each event has a `record_type` of `company_profile`, `person`, `organization` or
`role_held` and a `record_id` containing that record's UUID. The profile's `record_id` is the company
ID. `before` and `after` describe the canonical record fields with `null` on creation or deletion as
appropriate. `source` is either `null` or a pair of `document_id` and `document_version_id` as defined
by `documentVersionReferenceSchema`.

Write the event in the same transaction as the record change. Supply the actor, tenant, time, scope
and privilege through the existing event columns. Verify the source version belongs to the source
document and company. Apply the access rules of both the record and linked source when reading the
event. Use a stable tie-breaker such as event ID when ordering equal timestamps for historical views.

The directory RPCs append history through row triggers. Read history using the caller's
authenticated session. The directory migration revokes the service role's direct read and insert
grants on `public.events`.

## Point-in-time history

T22 loads from `public.events` with the verified caller's authenticated session and current Record
access. Select `id, company_id, kind, workspace_scope, privileged, created_at, created_by, payload`
with explicit filters for the requested `company_id`, `workspace_scope = 'record'`,
`privileged = false` and `kind` in `companyRecordHistoryEventKinds`. The eight kinds are the
`record.<record_type>.created` and `record.<record_type>.updated` pairs for the four record types.
Request UTC from PostgREST with `Prefer: timezone=UTC` and preserve the timestamp strings, including
microseconds. Bound the query by `created_at <= cutoff` and order by `(created_at, id)` ascending.

Call `replayCompanyRecordHistory({ companyId, cutoff, events })` with the complete authorized
history through the cutoff. Use a consistent read and a bounded event count. Refuse a truncated
load. Replay detects missing creates and breaks in the supplied before/after chains. It cannot
detect a record with no supplied events, a missing final edit or an omitted edit with identical
before and after states, such as an appointment evidence update. Source links, including charter
and bylaws links, require current authorization to the exact linked record or version before display
or retrieval. Resolve links within the requested tenant using the caller's session.

`cutoff` and the projected `created_at` accept explicit UTC ISO timestamps with seconds, `Z` or
`+00:00`, and up to six fractional digits. The result contains `companyId`, `cutoff`, and `timeline`
as well as `profile`, `people`, `organizations` and `appointments`. Timeline events preserve the
projection, including the event ID, nullable actor (`created_by`), original timestamp (`created_at`),
before and after values and exact source IDs. They are ordered by UTC instant and then event ID.
Each historical state is `{ id, state }` from the last event at or before the inclusive cutoff.
Collections follow the order their create events appear in the timeline. An absent profile is
`null`, and absent collections or timeline entries use empty arrays.

Creation requires a null `before`, and both actions require a canonical `after`. Directory events
contain only `name` in each snapshot and always have `source: null`. Profile and appointment events
can carry evidence with its exact document and version IDs. Updates require a change in the snapshot
unless an appointment update carries evidence. Each event must match its record type, tenant and
nonprivileged Record scope. Replay compares event, tenant and record IDs case-insensitively and
retains the projected values. Snapshot comparisons use the exact stored field values, including UUID
references. Invalid projections, duplicate event IDs and inconsistent chains throw a fixed error
that omits input details. Replay validates all supplied rows, including any later than the cutoff.

Choose the historical appointment snapshot using the event cutoff. Pass its `state` and an explicit
`YYYY-MM-DD` date to `appointmentCoversDate` to test the term's inclusive civil dates. A null end
date represents an open term. The cutoff controls which corrections are visible, and the civil
date controls whether the selected snapshot covers that day.

The API uses the existing Zod 4.6.7 dependency (MIT). It requires no runtime configuration.
