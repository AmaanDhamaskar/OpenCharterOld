# Equity review and execution reads

These PostgreSQL operations read the immutable [Equity proposal](equity-proposals.md) and
[decision](equity-approvals.md) journals. Use the acting administrator's authenticated
Supabase session for review and decision recovery. The worker uses its existing
`service_role` credential for execution input after independently verifying the human
session and resolving the company, user and current membership. The journals and internal
SQL helpers remain private.

## Review pending proposals

Call `public.list_pending_equity_proposals` with the workspace company and the admin
membership UUID and current `updated_at` version. PostgreSQL derives the actor from
`auth.uid()` and checks all four identifiers. The call takes the expected ledger revision
from the current company context. The initial empty ledger has revision zero.

| Parameter | Required value |
| --- | --- |
| `p_company_id` | Company UUID under review |
| `p_membership_id`, `p_membership_updated_at` | Exact current admin grant UUID and timestamp |
| `p_expected_revision` | Expected ledger head as a bigint, sent as an exact decimal string when the client cannot represent it as an integer |
| `p_limit` | Integer from 1 to 50, default 25 |
| `p_before_proposed_at`, `p_before_request_id` | Both omitted on the first page. Copy both from the last item for the next page. |

The scalar JSON response echoes `company_id`, `actor_id`, `membership_id`,
`membership_updated_at` and `expected_revision`. It contains `item_count`, `has_more` and
`items`, ordered newest first by `proposed_at` and then descending `request_id`.
Each page reflects the state at the start of that SQL statement. A decision or grant
change may remove an item between pages. If the ledger changes, reload the current
head and restart the list.

Each summary contains `company_id`, `request_id`, `submission_id`, `proposed_by`,
`proposer_membership_id`, `proposer_membership_updated_at`, `proposed_at`, `intent`,
`source`, `expected_revision`, `batch_size`, `batch_sha256` and `review_sha256`.
Use those exact identifiers and digests to fetch a proposal for display and explicit
confirmation. Pending requests require an undecided proposal, the live ledger head,
the original current proposer grant and all referenced evidence versions.

Call `public.read_pending_equity_proposal` with the same company, grant, timestamp and
expected revision, plus the item's `p_request_id` and `p_review_sha256`. The detail
contains the same summary fields, the acting admin's `actor_id`, `membership_id` and
`membership_updated_at`, the complete ordered `objects` and `evidence` arrays,
`evidence_count` and `import_context` (JSON null for native proposals). The evidence
array holds exact version links. Retrieve any document content through the existing
authorized vault read path. A transaction without an instrument or consent link must
be shown with the corresponding missing evidence.

## Recover a decision receipt

If `record_equity_decision` returns an ambiguous outcome, call
`public.read_equity_decision_status` with the same authenticated administrator and
the exact company, request UUID, review digest, prior ledger revision and grant used
for the attempted decision. The parameters are the same as for pending detail.
A matching response has precisely the [decision receipt](equity-approvals.md#record-a-decision)
shape. It carries the recorded choice, which the caller compares with the attempted one.

The grant must still be current and must match the grant recorded in the decision.
Either an approval or a rejection can be recovered after other state changes,
including a changed ledger head or a revoked proposer grant. The response contains
decision metadata only. An unavailable receipt leaves the outcome unconfirmed for
that exact lookup. Recover authoritative state before offering another confirmation,
and require an explicit human decision for any fresh review.

## Load approved worker input

Call `public.read_approved_equity_proposal` only in the trusted worker. Pass the
verified actor as `p_actor_id` and the exact decision UUID as `p_decision_id`, along
with the parameters used for the review detail. The actor and current grant must be
the ones that recorded the approval. The request, approval, company, review digest
and expected revision must agree. The read rechecks the current ledger head, the
original proposer grant and all evidence versions. A rejected, consumed, replaced
or stale approval is unavailable.

The result contains the same summary, batch and evidence fields as review detail,
with the decision receipt under `approval`. Validate the complete response and its
identities before using it. Revalidate every OCF object against the pinned v1.2.1
schemas, resolve references and validate the resulting state at that revision before
calling the [atomic posting operation](tasks/M2/M2-T23-atomic-posting.md). The posting
operation must independently lock and recheck authority, revision, evidence and
approval consumption.

## Verify review metadata

Import the review contracts from `@opencharter/equity/server` in Node.js server code.
Pass each scalar response as UTF-8 bytes before any transport JSON parsing. Queue
pages are limited to 48 KiB and receipts to 2 KiB. A malformed or mismatched result
returns `undefined`. Map this result to a fixed web or worker diagnostic and keep
response contents, validation details and digests out of logs. Proposal metadata
retains the canonical UTC timestamps, including microseconds, and decimal revision
strings emitted by PostgreSQL.

`parsePendingEquityPage` takes the independently verified company, actor, current
admin grant ID and version, and expected revision, plus the requested `limit`
(default 25) and optional `before` pair. It verifies that the page fits the limit,
that `has_more` requires a full page, and that every item is scoped to the company
and revision. Items must descend strictly by full `proposed_at` and `request_id`
below the supplied cursor. Request and submission IDs must be unique within the
page. Send the verified `nextCursor` pair for continuation when it is present.

`parseEquityDecisionReceipt` verifies the result of either decision RPC against
the independent company, actor, exact grant, request, expected revision, intent,
review digest and attempted choice. Supply the decision ID as well when it is
already known. For recovery, use the revision from the attempted decision. A
verified receipt describes a recorded choice. Execution requires the worker's
independent authorization, full response verification and atomic posting checks.

## Verify a full proposal

`parsePendingEquityProposal` takes the verified review `identity` and exact
`summary` selected from a validated queue page. It binds all summary fields and
both digests to the detail. `parseApprovedEquityProposal` takes the independently
verified actor, company, admin grant and version, plus the expected revision,
intent, request UUID, decision UUID and both digests from the authorized
execution request. It checks the nested approval and binds its exact proposal
and decision identities. A decision receipt alone cannot supply execution input.

Both parsers validate every object against the pinned OCF v1.2.1 schemas, check
counts and unique object IDs, and recompute the batch and review digests using
the expected digests supplied by the caller. Evidence contains only transaction,
kind, document and document-version identifiers. Each link names a transaction
in the proposal and each transaction can have one link per kind. OCF transaction
types include both stakeholder change events. Persisting those event links
depends on [the T24 proposal write changes](tasks/M2/M2-T24-transaction-sources.md).
Use authorized vault reads to obtain content and display missing links separately.
Native proposals carry null import context. Import context preserves manifest
metadata and package digest, and its issuer must match the proposed issuer.

The aggregate response decoder allows 10,616,832 bytes. Verification also
applies the 8 MiB objects, 2 MiB evidence and 64 KiB import-context JSONB ceilings
separately. Original package uploads remain subject to the per-file OCF limits.
The response contains a flattened batch and cannot repeat checks against the
original files. [Exact byte limits](ocf-json.md) and [PostgreSQL digest rules](equity-proposal-identity.md)

The worker should load the full company history at the independently verified
revision and check the combined history with `buildOcfIndex`, then validate the
resulting state before requesting atomic posting. Pending detail can contain
references to earlier records. Verify current authority independently, including
the active admin grant, original proposer grant and authorized vault versions.
The posting RPC must lock and recheck the approval, authority and revision.

The Node.js-only subpath also exposes the OCF package decoder and encoder,
the reference index, OCF file and proposal response decoders and the proposal
identity helpers. The web and worker use `@opencharter/equity` workspace
version 0.0.0 (AGPL-3.0-or-later). The contracts reuse Node.js 24, Zod 4.6.7
(MIT), Ajv 8.20.0 (MIT) and the separately licensed pinned OCF schemas. The
subpath adds no external dependency or runtime configuration.

## Consistency and diagnostics

Use POST for all four Supabase RPCs, send parameters in the request body and disable
caching on the caller and any intermediary.

All four functions require READ COMMITTED and use the statement snapshot without
row locks. These reads create no decision, posting, audit record or reservation.
The database sends each result as one scalar JSON value so a transport row limit
cannot remove individual objects or evidence links. Reject missing or malformed
responses and verify that array lengths match `item_count`, `batch_size` and
`evidence_count` where applicable. Use exact JSON decoding for OCF numbers and
preserve revision strings and all available timestamp digits, including
microseconds. Digests are lowercase hex. Use bound parameters and keep requests,
responses, digests, evidence and credentials out of URLs, logs and caches.

| SQLSTATE | Meaning |
| --- | --- |
| `22023` | Invalid read parameters |
| `25000` | Transaction isolation must be READ COMMITTED |
| `42501` | Required execution privilege or current authority unavailable |
| `P0002` | Exact review, receipt or execution input unavailable |

The migration uses the existing PostgreSQL 17 and Supabase Auth APIs. It adds no
dependencies or runtime configuration and is licensed under AGPL-3.0-or-later.
