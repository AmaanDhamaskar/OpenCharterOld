# Vault storage

Vault data lives in PostgreSQL. Each table has a UUID `id` that defaults to a generated value,
a required UUID `company_id`, and `created_at` and `updated_at` timestamps with time zone.
`created_by` records the creating actor's UUID. The worker supplies the verified user UUID for
documents and versions. A key created during deployment setup can have a null actor. Historical
actor UUIDs survive membership revocation.

| Table | Storage contract |
| --- | --- |
| `company_keys` | One row per company. `wrapped_key` is the M0 `WrappedCompanyKey` JSONB object. The master key stays in `APP_ENCRYPTION_KEY`. A master key rotation replaces the envelope around the same data key. |
| `documents` | `title` is required and at most 255 characters. `folder` uses `formation`, `equity`, `financings`, `governance`, `contracts`, `ip`, `compliance`, `tax`, `audit` or `fundraising`. `metadata_revision` starts at 1 and advances on catalog edits. `workspace_scope` uses M0 scope IDs. `privileged` starts at `false` and is immutable once the document is created. A privileged document requires the `legal` scope. |
| `document_versions` | `(company_id, document_id)` references the parent's `(company_id, id)`. The positive integer `version_number` is unique per tenant and document. `media_type` is a lowercase MIME type with no parameters, at most 127 characters. `size_bytes` is an integer from 0 to 8,388,608 inclusive. `content_sha256` is the lowercase hexadecimal SHA-256 digest of the original bytes. `encrypted_payload` is the original's T02 envelope. Versions are append-only. |
| `document_tags` | One row per normalized label per document. A composite foreign key references `documents (company_id, id)`. Each document has at most 20 distinct tags. |

See the envelope and rotation contract for company keys. [M0 company key wrapping](decisions/0003-company-key-wrapping.md)

## Versions

A version requires a persisted key in the same company. Allocate its UUID before sealing. The T02
worker API authenticates the company UUID, document UUID, version UUID and purpose. Use the `original`
purpose for `encrypted_payload`. The JSONB object has exactly four fields. `formatVersion` is `1`.
`nonce`, `ciphertext` and `tag` are canonical unpadded Base64url. The nonce is 12 bytes, the tag is
16 bytes and the decoded ciphertext length equals `size_bytes`. The constraints validate envelope
shape and size. The worker authenticates the envelope when opening it.

Fetch the latest version metadata by filtering on both `company_id` and `document_id` and ordering
by `version_number DESC`. Downstream foreign keys use `(company_id, id)` for a document or version,
with the version's UUID identifying an immutable source.

## Access

| Database role | Direct permissions |
| --- | --- |
| `anon` | No vault access. |
| `authenticated` | Read `documents`, `document_tags` and the explicitly granted version metadata columns below. Denied access to `company_keys` and all direct vault mutations. |
| `service_role` | Execute the vault read and write RPCs. The vault tables and `audit_log` grant this role no direct access. |

Select version metadata by naming `id`, `company_id`, `document_id`, `version_number`, `media_type`,
`size_bytes`, `content_sha256`, `created_at`, `updated_at` and `created_by`. A wildcard projection is
denied because it includes `encrypted_payload`.

The user's Supabase session reads documents in its authorized workspace scopes. Privileged items
require both effective Legal scope and the `admin` or `counsel` role. Each version inherits the
parent document's access. The helpers in `opencharter_private` use the current caller's M0 membership.
`can_access_document_scope(company_id, workspace_scope, privileged)` evaluates those checks for an
explicit tenant and scope. `can_read_document(company_id, document_id)` checks the specific document
and returns false for missing or inaccessible documents.

Read tags with the user's Supabase session, filtered by `company_id` and the selected document ID
when opening a document. For a scoped filter list, select distinct tag values within the company.
Every tag row inherits its document's visibility. The same label on several documents returns rows
for the visible documents. Clearing a document's tags removes its attachments. Historical tags
remain in the scoped document events.
Read the editable fields, metadata revision and related tags together in one user-scoped query.
This supplies the revision for the exact catalog state shown in the editor.

Normal workspace routes obtain the explicit company ID from the verified session's default company.
The worker always uses the trusted company ID and verifies the caller's identity. Keep privileged
material and metadata out of search, extraction and external calls in M1.
[M1 integration decisions](decisions/0007-record-vault.md)

## Worker reads

Call `read_vault_document_version(p_company_id, p_actor_id, p_document_id, p_version_id, p_purpose)`
with the worker's service credential. Take the company and actor from the verified request context.
Supply an exact document UUID and version UUID. The worker sets the purpose from the operation it
handles. Use `download` for an original file download or `view` for interactive viewing of the
original. The RPC accepts only these two purposes.

The RPC holds the current membership using the same company-then-membership lock order as the
write RPCs. It applies the metadata visibility rules before locking the authorized document or
fetching envelopes. Counsel and finance can read Equity versions when assigned that scope. A
missing membership yields `42501`. Missing or inaccessible documents and versions, including
mismatched IDs, yield the same `P0002` error. Missing inputs and unsupported purposes yield `22023`.

The worker receives the write receipt fields plus `content_sha256`, `encrypted_payload` and
`wrapped_key`. The file envelope uses the `original` cryptographic purpose for both retrieval
operations. Wait for the audited SQL transaction to commit, then authenticate the file envelope
against the exact company, document and version and verify its digest before releasing file bytes.
Keep both envelopes and all keys inside the worker.

Each successful call appends one `vault.document.read` entry to `audit_log` in the same transaction.
The audit entry stores the company, actor and access time in the audit columns, with `document` as
the resource type and the document UUID as the resource ID. Its `details` contain only
`document_version_id` and `purpose`. Audit insert failures abort retrieval. A successful retry
records another access. The current admin of the source company can read its audit records through
their session. The service role has no direct audit read or write grant. Membership and invitation
triggers and approval functions continue to record access changes.

## Worker writes

The worker calls these RPCs with its service credential. It takes `p_company_id` and `p_actor_id`
from the verified request context. Each RPC locks the company and the actor's current membership in
that order. This serializes with membership changes. The requested scope must be effective for the
actor. Counsel and finance have read access in Equity. Privileged documents require the Legal scope
and an admin or counsel role. The company, scope and privilege of an existing document are
immutable.

| RPC | Arguments after `p_company_id` and `p_actor_id` | Result |
| --- | --- | --- |
| `ensure_vault_company_key` | `p_workspace_scope`, `p_privileged`, `p_wrapped_key` | The stored wrapped envelope. Concurrent initializers use the first committed candidate. |
| `create_vault_document` | `p_document_id`, `p_version_id`, `p_title`, `p_folder`, `p_workspace_scope`, `p_privileged`, then the version fields below | A receipt for version 1, persisted atomically with the document and creation event. |
| `append_vault_document_version` | `p_document_id`, `p_version_id`, `p_expected_version_id`, then the version fields below | A receipt for the next version, persisted atomically with its event. The expected version must be the document's head when the RPC holds its lock. |

The version fields are `p_media_type` (text), `p_size_bytes` (integer), `p_content_sha256` (text)
and `p_encrypted_payload` (the T02 JSONB envelope). The receipt fields are `company_id`,
`document_id`, `document_version_id`, `version_number`, `media_type`, `size_bytes`, `created_at`
and `created_by`. Allocate the document and version UUIDs before encryption. Use the winning wrapped
key returned by the key RPC to seal the version, since another initializer can win. Keep wrapped
and unwrapped keys inside the worker.

Reuse the same IDs and logical request for a retry. Creation compares the original title, folder,
scope and privilege. Both writes compare the actor, file size, media type and digest with the
committed version. A retried append must name the same predecessor even after the head advances.
The worker may reseal the same bytes and the RPC returns the committed receipt. A stale head or
reused ID with different inputs yields SQLSTATE `23505`. Malformed input for a new write yields
`22023`. The append RPC checks the document's scope and privilege before taking the document lock.
A missing or inaccessible document yields `P0002` without waiting on a document row lock. Missing
actor authority yields `42501`. At stricter isolation PostgreSQL can return a serialization failure
(`40001`), which requires a new transaction. Map database errors to safe responses in the worker.

Key initialization uses the unique company key constraint and commits independently of the
upload. A company key can remain ready for a later attempt if its upload fails. Key rotation is a
separate maintenance operation.

## Worker metadata edits

T09 uses the T31 service client to call `edit_vault_document_metadata` with these named arguments.

| Argument | Type | Source |
| --- | --- | --- |
| `p_company_id` | UUID | Verified company context. |
| `p_actor_id` | UUID | Verified user context. |
| `p_document_id` | UUID | Document to edit. |
| `p_expected_version_id` | UUID | Head version displayed when the edit began. |
| `p_expected_metadata_revision` | Integer | Positive revision read from `documents.metadata_revision`. |
| `p_title` | Text | Complete replacement title, at most 255 characters and containing non-whitespace. |
| `p_folder` | Text | Exact folder from the vault taxonomy. |
| `p_tags` | Text array | Complete replacement label set. An empty array clears all tags. |

Supply every field. Each tag input is at most 128 bytes and uses ASCII letters, digits, spaces,
hyphens or underscores. The RPC lowercases it, trims and collapses ASCII spaces, and requires
1–48 characters beginning with a letter or digit. It rejects duplicates after normalization and
returns tags in ascending ASCII order.

The RPC uses live T05 write permissions, authorizes access before locking the document, then checks
the expected head and metadata revision under the same document lock used for version appends. A
successful change increments the metadata revision once. A canonical no-op returns the current
receipt and creates no event. The receipt contains `company_id`, `document_id`,
`document_version_id` (the checked head), `title`, `folder`, `workspace_scope`, `privileged`,
`metadata_revision`, `tags` and `updated_at` (UTC). Appending a version advances the document's
timestamp and head. Moving a document to a different folder preserves its workspace scope and
privilege.

Map a missing or non-writable document to the same `P0002` response. Missing membership yields
`42501` and invalid inputs yield `22023`. A stale head or revision yields `23505`. Reload the
current state before presenting another edit. At stricter isolation, `40001` requires a new
transaction. Surface safe application errors through T31.

## Write history

The event kinds `vault.document.created`, `vault.document.version_appended` and
`vault.document.metadata_edited` store the document's company, scope, privilege, actor and write
time in the append-only event columns. The event payload
has `record_type: "document"`, `record_id` and `source` with the exact `document_id` and
`document_version_id`. The `before` and `after` snapshots contain the title, folder,
`workspace_scope`, `privileged`, `metadata_revision`, `tags` and a `latest_version` receipt.
Events recorded before the tag migration have implicit revision 1 and empty tags. Creation has a
null `before`. A metadata edit uses the checked head as its source and keeps that version in both
snapshots.
Reconstruct document history in `(created_at, id)` order. Snapshot fields are explicitly selected so
that bodies, envelopes, keys and content digests stay out of events. Read the history with the
caller's session under the same tenant, scope and privilege rules as the document.

The schema uses PostgreSQL 17 and adds no dependencies, licences or deployment configuration.

## Local concurrency checks

With the local Supabase PostgreSQL container running, run `bash scripts/db/vault_write_races.sh`
from the repository root. The script uses the local Docker socket at `/var/run/docker.sock`
and the `opencharter` project by default. Set `OPENCHARTER_LOCAL_PROJECT_ID` to select a
different local project's container. The script applies each migration in its own transaction
before loading synthetic fixtures. The disposable PostgreSQL cluster is reachable only through
a private Unix socket and is removed on exit.

The check verifies that two concurrent key initializers receive the same stored envelope.
Concurrent appends against the same head produce one version event, and concurrent catalog edits
against the same revision produce one edit event. Unauthorized writes return the missing-document
error while another session holds the restricted row lock. An edit waiting on a workspace
revocation observes the updated authority after it commits. An edit with a repeatable-read
snapshot must retry after a concurrent append commits.
