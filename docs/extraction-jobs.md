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

## Source and result integration

T38's definer RPCs use
`opencharter_private.lock_document_extraction_attempt(p_company_id, p_document_id, p_version_id, p_attempt)`.
It returns a `public.document_extraction_jobs` row after locking the exact job and then checking
current authority under the company and original uploader's membership locks. It checks expiry
again after waiting for authority. Its errors use the same `22023` and `P0002` contract. Resolve
source and result identity from that row. T38 supplies audited original retrieval and atomic
publication. Recheck the lease time before the success transition, in the transaction that
persists all required encrypted derivatives. Success sets `status = 'succeeded'`, clears
`lease_expires_at` and `last_error_code`, and sets `finished_at` and `updated_at`. T11 exposes no
success RPC. T38 handles identical publication replays against the committed results under
current source authority.

T12 claims with the configured company, retrieves and audits the original through T38, converts
and validates the source, then uses T38 to publish encrypted results. Use the failure RPC for
classified processing errors while the lease and source authorization are still valid. When a
lease is lost, stop processing and release local resources. T39 supplies scoped user reads for
status and derivatives.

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
