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
  200 Unicode code points. The appointment `title` follows the same rules. Use directory UUIDs when
  linking records and let people with the same name have distinct entries. Keep contact details and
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

The API uses the existing Zod 4.6.7 dependency (MIT). It requires no runtime configuration.
