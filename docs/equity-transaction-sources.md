# Equity transaction evidence

Reviewers can link each OCF transaction to one instrument version and one approving consent version
when submitting an [Equity proposal](equity-proposals.md). Each link identifies the exact OCF
transaction ID, evidence kind, vault document UUID and vault version UUID. The review digest covers
those links. It changes when any link changes, even if the substituted document has the same title.
The version remains the one reviewed when another version is added.

Proposal submission and posted evidence reads use the same OCF v1.2.1 transaction classification.
It covers the schema-validated `TX_` records and the `CE_STAKEHOLDER_RELATIONSHIP` and
`CE_STAKEHOLDER_STATUS` change events in the OCF Transactions file.

[Atomic posting](equity-posting.md) rechecks the approved links and current authority under the company
lock. The committed OCF row points to the posting journal entry that consumed the approved request.
The posting, matching approval decision and review digest connect that row to the exact immutable
proposal. All joins use the same company. The evidence stays in the proposal journal and becomes
available as posted evidence only when the posting succeeds.

An administrator's posting approval authorizes entering the transaction into the ledger. Corporate
consent requires its own evidence. M2 records the vault version identified during review for
counsel to assess. M4 and M5 can extend the evidence
with an authoritative signature envelope and governance consent record when those records exist.
Preserve the exact historical vault versions and keep the application posting decision separate.

## Read posted evidence

Send a POST to `/rest/v1/rpc/read_posted_equity_evidence` using the verified reader's Supabase bearer.
The function uses the authenticated subject and checks their current Equity scope and the exact
membership version. Access is limited to admins and Equity-scoped members, counsel and finance.

| Parameter | Value |
| --- | --- |
| `p_company_id` | Workspace company UUID |
| `p_membership_id`, `p_membership_updated_at` | Reader's current grant UUID and timestamp, including all microseconds |
| `p_transaction_row_ids` | 1–250 unique `ocf_objects.id` UUIDs for OCF transactions from the [scoped ledger read](equity-reading.md) |

The scalar JSON result echoes `company_id`, `actor_id`, `membership_id` and `membership_updated_at`.
`items` contains one object per requested row in the same order as the input. Each item has
`transaction_row_id`, `instrument` and `consent`. Each evidence field is JSON null if the corresponding
authorized version is absent. A present field contains only `document_id` and `document_version_id`.
Each link is checked separately against the current vault catalog. If a reviewed version is missing
or its document leaves the nonprivileged Equity catalog, that field becomes null. The read
continues to return any eligible counterpart and the reviewed version remains recorded in proposal
history. Postings with no source links retain both nulls. Resolve displayed links with
`vaultPath("equity", { documentId, versionId })` and use the existing vault authorization at the destination.

Callers should validate the exact response shape, echoed identities, length and ordered row IDs,
then associate the returned row UUIDs with the OCF IDs from their validated ledger. Review and
check surfaces should report missing instrument and missing corporate consent independently.
The pending proposal reader provides the same link kinds in its `evidence` array. An authorization,
transport or response error makes the review unavailable. A complete response with null links
supports the missing-evidence findings. Keep links and identifiers out of logs and shared caches.

Each read uses a single READ COMMITTED statement snapshot. The grant must belong to the authenticated
reader. Grant changes invalidate the old version.
When loading evidence in multiple batches for one snapshot, use the same grant version for all batches
and reject the result if the reader's verified grant or session changes. Read OCF objects using the
existing [bounded ledger projection](equity-reading.md).

| SQLSTATE | Meaning |
| --- | --- |
| `22023` | Invalid input, including a null, duplicate or oversized row list |
| `25000` | Transaction isolation must be READ COMMITTED |
| `42501` | Authentication, execution privilege or current Equity grant unavailable |
| `P0002` | At least one row is missing, outside the company or outside the transaction projection |

This migration uses the project's existing PostgreSQL 17 and Supabase PostgREST versions and
configuration. It is licensed under AGPL-3.0-or-later.
