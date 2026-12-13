# Document extraction queue

PostgreSQL 17 uses `(company_id, document_version_id)` as the job's primary key. Each version has
at most one job, so the scoped version UUID also identifies the job. A foreign key binds that
identity to the exact document and original uploader. The migration queues existing nonprivileged
versions. It queues each new nonprivileged version in the same transaction as the vault write.
A replay of a committed write keeps its existing job and status. Both scheduling and job identity
validation exclude privileged versions. The queue stores IDs, status, attempt, timing and a fixed
error code. It adds no dependency, licence or deployment setting.

## Worker RPCs

Use the worker's service credential and take `p_company_id` from server configuration. Poll only
that company. Take the document, version and attempt for each later call from that claim. The
uploader comes from the immutable version. The database rechecks that actor's current membership
and visibility of the nonprivileged source. All other application roles lack RPC access. Direct
table access is denied to all application roles, including the service role.

| RPC | Named arguments | JSON result |
| --- | --- | --- |
| `claim_document_extraction_job` | `p_company_id` (UUID) | `company_id`, `document_id`, `document_version_id`, `actor_id` (UUIDs), `attempt` (integer), `lease_expires_at` (UTC timestamp). Returns `null` when the poll yields no claim. |
| `fail_document_extraction_job` | `p_company_id`, `p_document_id`, `p_version_id` (UUIDs), `p_attempt` (integer), `p_error_code` (text) | `status` (`queued` or `failed`), `available_at` (next retry time or `null`), `finished_at` (terminal time or `null`), `last_error_code` (text). Timestamps use UTC. |
| `read_document_extraction_source` | `p_company_id`, `p_document_id`, `p_version_id` (UUIDs), `p_attempt` (integer) | Exact private original receipt described below. |
| `complete_document_extraction_job` | `p_company_id`, `p_document_id`, `p_version_id` (UUIDs), `p_attempt` (integer), `p_text_status` (text), `p_page_count`, `p_proposal_count` (integers), `p_text_envelope`, `p_suggestions_envelope`, `p_pdf_envelope` (JSON) | `company_id`, `document_id`, `document_version_id` (UUIDs), `attempt` (integer), `status` (`succeeded`), `finished_at` (UTC timestamp), `text_status` (text), `page_count`, `proposal_count` (integers), `has_pdf` (boolean). |

### Worker client for T12

Create one `createExtractionRpc(configuredCompanyId)` instance from
`apps/worker/src/documents/extraction-rpc.ts` at worker setup. Use the company UUID from trusted
worker configuration. The factory returns `null` for invalid configuration. It uses
`NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from the worker environment, with the
same origin, TLS and credential rules as the vault client. [Worker vault RPC configuration](vault-rpc.md)

- `claim(signal)` polls the configured company and returns a claim or `null` on success.
- `readOriginal(claim, signal)` returns the audited T34 receipt for the claim.
- `fail(claim, code, signal)` reports one of the four processing failure codes below.
- `complete(claim, publication, signal)` sends the six publication fields from the RPC table
  (`p_text_status`, counts and envelopes) and returns the matching completion receipt.

Pass the frozen claim from this client instance to each follow-up call. The client derives the
company, document, version and attempt from that claim. SQL verifies the attempt's lease and
source authority. The source receipt must also match the claim's original uploader. Each operation
returns `{ ok: true, data }` or `{ ok: false, error }`. `inaccessible` signals loss of the exact
attempt or its source authority. `serialization` signals a database serialization failure.
The remaining categories are `denied`, `conflict`, `malformed` and `unavailable`.

Use one abort signal for shutdown and a signal with a deadline before lease expiry for work on
each claim. Each transport call has its own 10-second deadline, covers uploads and response
reads, and closes pending connections on cancellation. T12 bounds concurrent jobs and decides
when to retry. Use identical encrypted envelopes for completion retries. Cancellation alone
leaves the database transaction outcome unknown. The client makes one direct, uncached JSON
POST per call and does not follow redirects. No additional environment variables or dependencies
are introduced. The transport uses the existing Node.js 24 runtime and Zod 4.6.7 (MIT).

### Claim and failure lifecycle

Each poll locks one ready row at a time and skips jobs already locked by other transactions. It
orders ready rows by their available time or expired lease time, then by version UUID. It issues
at most one claim and can settle up to 16 unusable jobs along the way. Continue periodic polling
after a `null` result. A claim uses a fixed 120-second lease and increments the attempt, which
also serves as the lease generation. The generation is checked alongside service authorization
and exact job identity. An expired lease can be claimed again if attempts remain. A third
expiration settles as `failed` with `lease_expired`. A poll encountering a job whose source is
inaccessible settles it as `failed` with `source_unavailable` and issues no lease for that job.

Use `conversion_failed` or `processing_failed` for retryable failures. The first two attempts
requeue after 30 and 60 seconds respectively. The third failure settles the job. Use
`invalid_source` or `unsupported_format` for permanent failures. The worker supplies only one of
these four codes. Keep file contents, tool diagnostics and credentials out of calls and logs.

`22023` signals missing arguments, an out-of-range attempt (valid range 1–3) or an invalid error
code. `P0002` covers mismatched IDs, expired or replaced attempts, repeated failure reports, and
revoked source access. On `P0002`, discard the attempt. A lost or interrupted worker can let its
lease expire. A retry of the failure call can settle only while that exact attempt is still
active. Retry a database serialization failure (`40001`) in a new transaction while the attempt
is current. Use bounded polling and concurrency and cancel work before lease expiry. The
120-second budget includes the converter's 20-second deadline and leaves time for bounded source
and result database calls.

## Source retrieval

The read locks the exact running job and rechecks the original uploader's current authority and
lease under the company and membership locks. Privileged sources are ineligible. Each released
receipt has an atomic `vault.document.read` audit entry with resource type `document`, the source
document as resource ID, the original uploader as actor, and details containing
`document_version_id`, `purpose` (`extraction`) and `attempt`. A failed audit aborts retrieval.
Each successful read, including a retry, records its own audit entry.

The JSON result has exactly `company_id`, `document_id`, `document_version_id`, `version_number`,
`media_type`, `size_bytes`, `created_at`, `created_by`, `content_sha256`, `encrypted_payload`, and
`wrapped_key`. It matches T34's `vaultVersionReadReceiptSchema`, including `created_by` as the
version uploader. T42 binds the three IDs and `created_by` to the trusted claim. The attempt is
bound by the read arguments and audited in SQL. Authenticate and verify the receipt and original
before conversion using T34's length and digest checks and the `original` encryption purpose.
[Original receipt and integrity contract](vault-download.md)

## Result publication

Send exactly the named arguments listed above. The original PDF requires JSON `null` for the
`p_pdf_envelope` argument (SQL `NULL`). DOCX and PPTX each require a canonical PDF envelope.
SQL derives this requirement from the stored media type of the claimed version. Other media types
must settle through the failure RPC. Complete all required derivatives together in one request.

| Argument | Encrypted payload or metadata |
| --- | --- |
| `p_text_envelope` | UTF-8 JSON array of `{ "page": 1, "text": "…" }` objects in ascending, consecutive page order starting at 1. Seal with purpose `text`. SQL requires more than two decoded bytes. |
| `p_suggestions_envelope` | UTF-8 JSON array of verified proposals in source order. Seal with purpose `suggestions`. With zero proposals, serialize as the two bytes `[]`. A nonzero proposal count requires more than two bytes. The proposal index is its zero-based array position. |
| `p_pdf_envelope` | Canonical PDF bytes for the accepted Office formats. Seal with purpose `pdf`. A present payload must contain at least one byte. |
| `p_text_status` | `text` for readable text and `scanned` when all pages have blank extracted text, including a blank document with pages. |
| `p_page_count`, `p_proposal_count` | 1–256 pages and 0–128 proposals. A scanned source has numbered pages, blank text and zero proposals. A readable document can also have an empty proposal array. |

Each envelope has exactly `formatVersion` (number `1`), `nonce`, `ciphertext`, and `tag`. The
three strings use canonical unpadded Base64url. The nonce is 12 bytes (16 characters) and the
tag is 16 bytes (22 characters). The ciphertext is bounded by 8,388,608 bytes (11,184,811
characters) per envelope. SQL validates framing, lengths, counts and the derivative set without
decrypting. The worker uses the shared signing helpers with the job's company, document, version
and purpose. It validates the arrays, counts, canonical PDF and exact UTF-16 citation spans before
sealing and verifies the stored arrays, counts and spans when opening results. Empty documents
with zero pages are invalid inputs. [Envelope format](decisions/0008-document-encryption.md)
· [Extraction ordering and review](decisions/0011-term-decisions.md)

T42 limits the UTF-8 request body of the completion call to 33 MiB (34,603,008 bytes). All other
requests and every successful response are limited to 12 MiB (12,582,912 bytes). Error bodies
are limited to 64 KiB (65,536 bytes). Use bounded concurrency. Keep the existing synchronous
vault limits. Completion receipts and the event contain only scoped IDs, times and result
metadata. The `vault.document.extraction_completed` event uses the source scope and original
uploader. Neither the audits nor the event contain document bytes, ciphertext, keys, digests or
proposal contents.

The `document_extraction_results` table has one immutable row per company and version and denies
direct application access. Completion rechecks source authority and the lease. It publishes the
row, clears the lease and last error, sets the job's `finished_at` and `updated_at`, and appends
the event in one transaction. A failed submission leaves the attempt and results as they were.
An identical completion replay under the original successful generation and current source
authority returns the same receipt without inserting a row or event. Reuse the exact encrypted
payloads and metadata when retrying a completion whose response was lost. Sealing again changes
the nonce and makes the replay conflict. Conflicting completion returns `23505`. An invalid
identity argument, metadata or envelope on active completion returns `22023`. `P0002` covers
missing or inaccessible jobs, expired or stale attempts, and revoked source access. A failed
write due to `40001` can be retried in a fresh transaction. Source reads still require a running
attempt after a completion replay would be allowed.

T12 claims with the configured company, retrieves and audits the original through T38, converts
and validates the source, then uses T38 to publish encrypted results. Use the failure RPC for
classified processing errors while the lease and source authorization are still valid. When a
lease is lost, stop processing and release local resources. T39 supplies scoped user reads for
status and derivatives.

Record human confirmation, correction or dismissal through the separate worker RPC after
verifying the exact proposal and its source. [Term decision contract](term-decisions.md)

## Worker payload validation

T50 supplies internal helpers in `apps/worker/src/documents/extraction-payloads.ts`.

| Caller | Helper |
| --- | --- |
| T12 | `serializeExtractionPayloads(pages, proposals, textStatus)` returns `textBytes`, `suggestionsBytes` and `metadata` with `page_count`, `proposal_count` and `text_status`. Pass the converter status and T04's ordered proposals. Seal the two buffers separately under their corresponding purposes. |
| T14 | `readExtractionPayloads(textBytes, suggestionsBytes, metadata)` returns frozen pages and proposals. Use matching review receipts for the same company, document and version with identical counts and text status. Pass the three metadata fields listed above. |
| T15 | `readExtractionText(textBytes, metadata)` returns frozen pages. Pass `page_count` and `text_status` from the search text receipt. |

Authorize and authenticate each envelope under its exact context before passing plaintext to a
reader. The readers take private `Uint8Array` views and validate their entire byte span. JSON must
be UTF-8 without a leading BOM, with strict shapes and unique decoded object member names. Legal
JSON whitespace, member order and string escapes are supported. Page numbers and source offsets
must represent exact integers in the original JSON, including when written with decimal points or
exponents. The same check applies to injected model responses. Zero suggestions use the exact two
bytes `[]` as required by publication. Invalid payloads raise `ExtractionPayloadError` with a fixed
message.

Pages are consecutive from 1 with at most 256 total, 65,536 UTF-16 units per page and 1,048,576
units per document. Page text preserves complete Unicode characters and its original whitespace.
Text status follows the converter's `trim()` test, so blank pages can appear within a readable
document and a scanned document retains its blank pages. The text JSON stays within the signing
envelope's 8 MiB ceiling.

The suggestions JSON uses T04's tighter limit of 262,144 UTF-16 units, which permits at most
786,432 UTF-8 bytes. The bound includes JSON escapes and framing. Batches beyond that limit are
rejected intact, even when their individual proposals fit. The validator rechecks normalized
values and complete source citations against the exact pages. It rejects duplicates and requires
ascending page, start and end order. Proposals with identical locations and different fields keep
their original relative order. Every valid index is the zero-based position in the supplied array.
[Term proposal validation](document-term-proposals.md)

The helpers use the existing Zod 4.6.7 (MIT) worker dependency, Node.js 24 platform encoding and
the existing signing envelope size constant. They require no configuration or new dependencies.

## Local database checks

The `pnpm test:db` suite checks direct grant denials and exercises all four queue policies with
test-only grants that roll back. The service role is covered by the grant denials because it bypasses
RLS. The policy tests run as anonymous and authenticated users, including each workspace role, an
admin from a second company, and a user without membership.

Run `bash scripts/db/extraction_jobs.sh` from the repository root with Docker available at
`/var/run/docker.sock` and the `public.ecr.aws/supabase/postgres:17.12.0.006` image already cached.
The script creates and removes a disposable PostgreSQL container with networking disabled. It
commits synthetic vault versions before the queue migration, then verifies exactly one queued job
per eligible version and none for the privileged version. Two worker sessions then claim different
ready jobs while the first transaction holds its lock. The second session has a one-second lock
timeout, and both jobs must retain exactly one active lease after commit.

T14 and T15 use the separate [authorized extraction reads](extraction-reads.md) to retrieve
user-scoped status, derivatives, decisions and search candidates.
