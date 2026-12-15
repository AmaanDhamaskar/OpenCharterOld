# Equity posting storage

`public.ocf_objects` stores each complete OCF object as JSONB, including references and decimal
strings. Its `object_type` and `ocf_id` match the literal string fields in the payload.
Identifier matching preserves case, whitespace and Unicode. A tenant-qualified SHA-256 index
enforces uniqueness across object types and supports long IDs. A digest collision fails closed.
The full identifier stays in the payload and in `ocf_id`.

Each object belongs to an `equity_postings` entry in the same company. Read a company's objects
in ascending `(ledger_revision, position)` order. A company with no postings is at revision
zero. A posting advances the revision by one, and each batch occupies consecutive positions
starting at one. Intent determines provenance. `post_native` yields `native` and `import_ocf`
yields `external`. Storage contains OCF objects and the posting journal. Equity calculations
belong in [the equity engine](ARCHITECTURE.md#6-equity-engine-packagesequity).

## Approval and batch identity

The journal records the request ID, the approval ID, the proposer, the approving administrator,
and proposal, approval and posting times. An admin or member with Equity proposal authority can
propose. A current company admin must approve. The same person can fill both roles. The recorded
UUIDs remain historical identities after a membership is revoked. The request and approval IDs
are each unique within the company. They identify the proposal and decision consumed by the posting.

The database digest function `opencharter_private.equity_batch_sha256` hashes the UTF-8 bytes of
PostgreSQL's JSONB text for the array
`["opencharter.equity.batch.v1", company_id, intent, expected_prior_revision, ordered_payloads]`.
The proposal record and atomic posting compute this digest against the exact reviewed array in
PostgreSQL.
The digest binds array order and the JSONB representation, which normalizes object property
order and whitespace between tokens.

The database checks the batch size and digest at transaction end. Each position must be filled
exactly once, so an incomplete or changed batch rolls back with its journal entry and a completed
batch cannot accept more objects. Both tables reject updates, deletes and truncation.

## Access and integration

Authenticated admins and members, counsel and finance with current Equity scope can select
`company_id`, `id`, `ledger_revision`, `source`, `position`, `object_type`, `ocf_id` and
`payload` from `ocf_objects` for their companies. Use an explicit column projection with the
company filter. The journal and its object link remain private. Direct writes are unavailable
to all browser roles and the worker's `service_role`. The service role has no direct reads.

[Equity proposals](equity-proposals.md) and [admin decisions](equity-approvals.md) are the
authoritative request and decision records. The [worker posting operation](equity-posting.md)
validates every payload against the pinned OCF schemas and checks the proposed state before
calling `commit_equity_posting`. The RPC rechecks authority under the company lock and consumes
the approval by recording the next revision. It inserts the journal entry and all OCF rows, then
checks `equity_postings_complete` inside the same exception-handling block. A failed check rolls
back the batch with a sanitized diagnostic. The history event and audit entry commit with the
posting. Use bound parameters and keep payloads and approval evidence out of logs.
[Current posting migration](../supabase/migrations/20261201003600_active_equity_decisions.sql)

The approved proposal binds separate instrument and corporate consent evidence to the exact OCF
transaction IDs. The posting links those records to the committed batch. An admin's decision to
post records the human approval of that ledger change.
[Transaction evidence](equity-transaction-sources.md) · [Decision 0013](decisions/0013-equity-boundaries.md)

The migration adds no runtime configuration or dependencies. It uses existing PostgreSQL 17
JSONB and SHA-256 functions and inherits the repository's AGPL-3.0-or-later licence.
The local database suite uses rollback-only fictional fixtures and reports assertion labels
and SQLSTATEs without payloads or evidence.
