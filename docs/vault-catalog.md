# Vault metadata edits

T09 registers `createEditMetadataHandler(rpc)` for `editMetadata` on the private worker route.
T16 can use T28's server-side JSON client to submit the operation. Read the document's editable
fields, head version and metadata revision with the caller's scoped session when opening the
editor. Use the head and revision from that snapshot for the save.
[Worker vault transport](worker-vault.md) · [Web vault client](vault-client.md) · [Vault storage](vault-storage.md)

## Payload

Supply exactly these six fields inside the `editMetadata` payload.

| Field | Required value |
| --- | --- |
| `documentId` | Document UUID. |
| `expectedVersionId` | UUID of the head version shown in the editor. |
| `expectedMetadataRevision` | Exact current metadata revision, an integer from 1 to 2,147,483,647. |
| `title` | Complete replacement title of 1–255 Unicode code points. NUL and unpaired surrogates are invalid. The worker preserves title text, including whitespace. PostgreSQL uses the database collation to determine whether the title contains a non-whitespace character. |
| `folder` | One of `formation`, `equity`, `financings`, `governance`, `contracts`, `ip`, `compliance`, `tax`, `audit` or `fundraising`. |
| `tags` | Complete replacement array of up to 20 labels. Use `[]` to clear all tags. |

Each submitted tag uses only ASCII letters, digits, spaces, hyphens and underscores and is at most
128 bytes. The worker trims and collapses ASCII spaces and lowercases the labels. Each normalized
label starts with a letter or digit and has 1–48 characters. Duplicates after normalization are
invalid. Labels go to the procedure in ascending ASCII order. Document and version UUID input is
case-insensitive. The worker uses the company and actor verified by T07. The database rechecks
their current write authority. Workspace scope and privilege are preserved when moving folders.

## Responses

A successful edit returns HTTP 200 with an uncached JSON object containing exactly the following
fields. Render `title` and `tags` as text.

| Field | Value |
| --- | --- |
| `company_id`, `document_id`, `document_version_id` | Lowercase UUIDs matching the verified company, requested document and checked head. |
| `metadata_revision` | The expected revision plus one for a change, or the expected revision for a canonical no-op. |
| `title`, `folder`, `tags` | The accepted title, folder and canonical, unique, ascending ASCII tags. |
| `workspace_scope` | `record`, `equity`, `legal`, `compliance`, `governance` or `fundraising`. |
| `privileged` | Boolean. A privileged document has `legal` scope. |
| `updated_at` | UTC timestamp with seconds and optional microseconds. |

A changed receipt follows an atomic metadata update and event append. A canonical no-op returns
the current receipt with its existing timestamp and revision. It creates no event.

| Status | Handling |
| --- | --- |
| 400 | Invalid payload, including duplicate tags, exceeded field limits or a title that PostgreSQL rejects. Show a validation error. |
| 401 | Caller credential is missing, invalid or expired. Reauthenticate. |
| 403 | Identity, membership or actor authority was denied. |
| 404 | The document is missing or unavailable for editing. Use one message for both cases. |
| 409 | The head or revision changed, or the revision limit was reached. Reload the scoped catalog before another edit. |
| 413 | The request exceeds the transport size limit. |
| 503 | The operation or service is unavailable, a deadline elapsed, or the worker rejected an upstream response. |

The worker error body is empty. If a save is interrupted after dispatch, reload the scoped catalog
to determine its current state before another edit. The worker makes a single procedure call per
edit. The operation uses the existing worker configuration, Node.js 24 LTS and Zod 4.6.7 (MIT).
[RPC configuration and failure mapping](vault-rpc.md)
