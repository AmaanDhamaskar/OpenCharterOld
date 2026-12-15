# Equity proposals

`public.equity_proposals` is the immutable request journal for native Equity changes and OCF
imports. It stores the complete ordered JSONB batch, separate vault evidence, import context when
applicable, the verified proposer and exact membership grant, and the expected prior ledger
revision. Historical user and membership UUIDs survive access revocation. Browser roles and the
worker's service role have no direct access to the table. Each successful submission records its
request ID, actor and time in Equity history and audit. Those records contain no OCF objects,
source evidence, import metadata or digests.

## Worker operation

The trusted worker may call `public.record_equity_proposal` using its existing `service_role`
credential. Before calling, independently verify the user session, resolve the current company and
Equity membership under [T04](equity-access.md), and validate the exact incoming OCF package or
native batch against the pinned official OCF v1.2.1 schemas. Validate object references, supported
operations, and the resulting state against the current ledger. Use bound parameters. Omit
payloads, reference details and credentials from diagnostics. The SQL procedure rechecks the
current membership and revision, validates bounded storage framing and evidence references, and
checks for duplicate or already-posted object IDs. Official schema and business validation remain
the worker's responsibility.

| Parameter | Required value |
| --- | --- |
| `p_company_id`, `p_actor_id` | Verified company and user UUIDs |
| `p_membership_id`, `p_membership_updated_at` | UUID and exact `memberships.updated_at` of the current company grant. Preserve all six fractional timestamp digits when present. |
| `p_submission_id` | Stable UUID for the logical submission, reused across retries within the same company |
| `p_intent` | `post_native` or `import_ocf`, which yield `native` and `external` provenance respectively |
| `p_expected_revision` | Expected ledger head as a bigint. An empty ledger is at zero. |
| `p_objects` | Ordered array of 1 to 4,096 complete OCF objects, up to 8 MiB |
| `p_evidence` | Ordered array of up to 8,192 evidence links, up to 2 MiB. Use an empty array when no evidence is supplied. |
| `p_import_context` | SQL NULL for native proposals. For imports, a context object up to 64 KiB. |

Size limits count UTF-8 bytes of PostgreSQL's JSONB text. A link contains `transaction_id` (the
literal OCF transaction ID from the batch), `kind` (`instrument` or `consent`), `document_id`
and `document_version_id` (canonical lowercase UUID strings). Each transaction can have one of
each kind. Links must point to the exact versions of nonprivileged Equity documents in the same
company. An older version can be cited. Missing links are available to the worker and reviewer as
findings. A consent link refers to corporate evidence whose validity the reviewer must assess.

Import context includes `ocf_version` (`1.2.1`), `issuer_id` matching the batch's single
`ISSUER` object, and the lower-case hex `package_sha256` computed by the worker from the
verified source package. Preserve the validated manifest strings `as_of` and `generated_at`,
and its optional `comments` array, including string spelling and comment order. Store context
separately from the official OCF objects.

## Identity and retries

The receipt contains `company_id`, `request_id` (the proposal row's UUID), `submission_id`,
`actor_id`, `membership_id`, `membership_updated_at`, `intent`, `expected_revision` (a decimal
string), `proposed_at`, and the lowercase hex `batch_sha256` and `review_sha256`. The batch digest
uses [the T06 representation](equity-storage.md#approval-and-batch-identity). The review digest is
SHA-256 over the UTF-8 bytes of the PostgreSQL JSONB array
`["opencharter.equity.review.v1", request_id, submission_id, actor_id, membership_id, membership_updated_at_epoch, proposed_at_epoch, batch_sha256_hex, evidence, import_context]`.
Epoch values are JSON numbers in seconds with PostgreSQL's microsecond precision. The review digest
binds the company, intent, revision and objects through the batch digest. Evidence order and
manifest metadata are part of the review binding.

The function requires READ COMMITTED so it can check the current ledger after waiting. It checks
authority, locks the company row with `FOR NO KEY UPDATE`, then locks and rechecks the membership
with `FOR SHARE`. Any future posting operation must acquire a conflicting company lock before
locking membership rows or reading the head. An exact retry at the same head with the original
current grant returns the original receipt. A changed submission returns a conflict. Lost authority
or revision drift denies a retry. A failed event or audit write rolls back the proposal and its
receipt together.

[M2-T22](tasks/M2/M2-T22-approval-requests.md) adds the explicit admin decision.
[M2-T48](tasks/M2/M2-T48-proposal-read.md) adds scoped retrieval for review and execution.
[M2-T23](tasks/M2/M2-T23-atomic-posting.md) rechecks the original authority and revision before
ledger insertion. [M2-T24](tasks/M2/M2-T24-transaction-sources.md) verifies and records evidence
for posted transactions. The proposal operation records only a request for human review.

The migration uses existing PostgreSQL 17 JSONB and SHA-256 primitives and inherits
AGPL-3.0-or-later. No dependencies or runtime configuration are added.
