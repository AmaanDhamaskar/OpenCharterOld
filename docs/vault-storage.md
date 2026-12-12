# Vault storage

Vault data lives in PostgreSQL. Each table has a UUID `id` that defaults to a generated value,
a required UUID `company_id`, and `created_at` and `updated_at` timestamps with time zone.
`created_by` records the creating actor's UUID. The worker supplies the verified user UUID for
documents and versions. A key created during deployment setup can have a null actor. Historical
actor UUIDs survive membership revocation.

| Table | Storage contract |
| --- | --- |
| `company_keys` | One row per company. `wrapped_key` is the M0 `WrappedCompanyKey` JSONB object. The master key stays in `APP_ENCRYPTION_KEY`. A master key rotation replaces the envelope around the same data key. |
| `documents` | `title` is required and at most 255 characters. `folder` uses `formation`, `equity`, `financings`, `governance`, `contracts`, `ip`, `compliance`, `tax`, `audit` or `fundraising`. `workspace_scope` uses M0 scope IDs. `privileged` starts at `false` and is immutable once the document is created. A privileged document requires the `legal` scope. |
| `document_versions` | `(company_id, document_id)` references the parent's `(company_id, id)`. The positive integer `version_number` is unique per tenant and document. `media_type` is a lowercase MIME type with no parameters, at most 127 characters. `size_bytes` is an integer from 0 to 8,388,608 inclusive. `content_sha256` is the lowercase hexadecimal SHA-256 digest of the original bytes. `encrypted_payload` is the original's T02 envelope. Versions are append-only. |

See the envelope and rotation contract for company keys. [M0 company key wrapping](decisions/0003-company-key-wrapping.md)

## Versions

A version requires a persisted key in the same company. Allocate its UUID before sealing. The T02
worker API authenticates the company UUID, document UUID, version UUID and purpose. Use the `original`
purpose for `encrypted_payload`. The JSONB object has exactly four fields. `formatVersion` is `1`.
`nonce`, `ciphertext` and `tag` are canonical unpadded Base64url. The nonce is 12 bytes, the tag is
16 bytes and the decoded ciphertext length equals `size_bytes`. The constraints validate envelope
shape and size. The worker authenticates the envelope when opening it.

Fetch the latest version by filtering on both `company_id` and `document_id` and ordering by
`version_number DESC`. The later upload transaction can lock the parent document before allocating
the next number. Downstream foreign keys use `(company_id, id)` for a document or version, with the
version's UUID identifying an immutable source.

## Access

| Database role | Direct permissions |
| --- | --- |
| `anon` | No vault access. |
| `authenticated` | Read `documents` and the explicitly granted version metadata columns below. Denied access to `company_keys` and all direct vault mutations. |
| `service_role` | Select and insert vault rows. Update only `company_keys.wrapped_key` and `documents.title` or `documents.folder`. The update triggers set `updated_at`. |

Select version metadata by naming `id`, `company_id`, `document_id`, `version_number`, `media_type`,
`size_bytes`, `content_sha256`, `created_at`, `updated_at` and `created_by`. A wildcard projection
also requests `encrypted_payload`, which is available only to the worker service role.

The user's Supabase session reads documents in its authorized workspace scopes. Privileged items
require both effective Legal scope and the `admin` or `counsel` role. Each version inherits the
parent document's access. The helpers in `opencharter_private` use the current caller's M0 membership.
`can_access_document_scope(company_id, workspace_scope, privileged)` evaluates those checks for an
explicit tenant and scope. `can_read_document(company_id, document_id)` checks the specific document
and returns false for missing or inaccessible documents.

Normal workspace routes obtain the explicit company ID from the verified session's default company.
Supabase's `service_role` bypasses RLS. Worker queries must always filter on the trusted `company_id`,
perform the caller's authority checks and authorize and audit content reads before decryption. T05
and T06 supply the atomic write and audited read operations. Keep privileged material and metadata
out of search, extraction and external calls in M1. [M1 integration decisions](decisions/0007-record-vault.md)

The schema uses PostgreSQL 17 and adds no dependencies, licences or deployment configuration.
