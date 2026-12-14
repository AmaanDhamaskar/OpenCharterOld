# Vault metadata queries

Import these internal readers from `apps/web/lib/vault/listing.ts` in server components and actions.
Each call rechecks the signed-in user and default company through `getVaultSession`. It uses that
session's bearer and the existing Supabase public API key, with RLS enforcing current membership,
workspace scope and privilege. Pass the workspace scope for the route. The Record profile uses
`record` when resolving a charter or bylaws reference. Legal browsing uses `legal`. A folder
organizes documents within a workspace, and moving folders preserves the workspace.

The workspace vault routes pass `expectedCompanyId` from their verified membership. This optional
input requires the reader's fresh session to select the same company before it queries PostgREST.
The session still supplies the tenant filter. [Vault routes](vault-browsing.md)

| Reader | Input | Result |
| --- | --- | --- |
| `listVaultDocuments` | `workspaceScope`, optional `folder`, `limit` and `cursor` | `{ items, nextCursor }` containing scoped catalog entries. |
| `getVaultDocument` | `workspaceScope`, `documentId` | One catalog entry, or `null` for a missing or inaccessible document. |
| `listVaultVersions` | `workspaceScope`, `documentId`, optional `limit` and `cursor` | `{ document, items, nextCursor }`, or `null` for a missing or inaccessible document. |
| `getVaultVersion` | `workspaceScope`, `versionId`, optional `documentId` | `{ document, version }`, or `null` if the version is missing, inaccessible or belongs to a different supplied parent. |

The supported workspace scopes and folder values follow the vault storage contract.
Document and version IDs accept case-insensitive UUID text. Pass numeric page sizes from 1 to 50
after parsing route parameters. The default page size is 20. Return the previous page's
`nextCursor` unchanged with the same filters, and restart from the first page when a filter changes.
`null` ends pagination. A page with no matches has an empty `items` array. [Vault storage](vault-storage.md)

The profile can resolve its stored version ID through `getVaultVersion` and use the returned
parent ID to build the vault link. When the route already contains both IDs, pass both so the
selection must match that parent. [Company profile fields](company-record.md)

The catalog orders by creation time descending, then document ID descending. Its cursor contains
`{ createdAt, id }` from the last returned item. Preserve all six fractional timestamp digits
when passing it back. History orders by descending `version_number`. Its cursor is the last
returned version number. Pages use the caller's live visibility on each request. Documents moved
between folders can change page membership, and newly appended versions appear when restarting
history from the first page.

Each catalog entry contains `id`, `company_id`, `title`, `folder`, `workspace_scope`, `privileged`,
`metadata_revision`, `created_at`, `updated_at`, `tags` and `head`. Render titles and tags as text.
`tags` contains sorted canonical labels. `head` contains `id`, `company_id`, `document_id` and
`version_number` of the latest version. A history or exact version entry adds `media_type`,
`size_bytes`, `created_at` and `created_by` to those version identity fields. Reads request UTC
from PostgREST and return timestamps with six fractional digits. Catalog cursors require a valid
UTC date and time with a year from 0001 to 9999. Version entries contain metadata only.

Use the displayed `document.head.id` and `document.metadata_revision` as the expected head and
revision when editing metadata. For an append, use the displayed head ID as the expected version.
The document, its tags and its current head come from one PostgREST response to a single SQL
statement. History and exact version selection also use that statement. Keep the expected head
and revision from the displayed entry until submission so the write can detect a stale edit.
For content access, send the exact document and version IDs through the audited download API.
[Catalog editing](vault-catalog.md) · [Vault download](vault-download.md)

Readers throw `VaultError` with a fixed message for `invalid_request`, `unauthenticated`,
`forbidden`, `unavailable`, `invalid_response` or `timeout`. Treat a missing or inaccessible item
the same in routes and user-facing messages. Each read has a ten-second deadline and uses
uncached GETs with redirect rejection and a 512 KiB response limit. Configure the PostgREST maximum
rows per result to allow at least 51 rows for the maximum page size and its lookahead.

The existing `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` supply the Data API
configuration. This internal interface uses existing Node.js 24 LTS, Next.js 16.4.6 (MIT) and
Zod 4.6.7 (MIT).
