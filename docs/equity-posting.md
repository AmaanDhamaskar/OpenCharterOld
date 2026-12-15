# Atomic Equity posting

The trusted worker calls `public.commit_equity_posting` after loading the
[approved proposal](equity-review-data.md#load-approved-worker-input). It verifies all returned
identities, revalidates the ordered OCF batch against the pinned OCF v1.2.1 schemas, resolves
references, and validates the resulting state against the approved prior revision. Send the same
validated objects to PostgreSQL using exact JSON serialization. The RPC relies on the worker for
OCF validation and deterministic Equity calculations.

Use a POST RPC under READ COMMITTED with the worker's `service_role` credential. Browser roles
have no execution grant. The worker takes the company and actor from verified request or job
context. Use bound parameters and keep the batch, evidence, digests and credentials out of logs,
caches and URLs.

| Parameter | Value |
| --- | --- |
| `p_company_id`, `p_actor_id` | Verified company and original approving administrator |
| `p_membership_id`, `p_membership_updated_at` | Original approver's current grant ID and exact timestamp, including microseconds |
| `p_request_id`, `p_decision_id` | Immutable proposal and its recorded approve decision |
| `p_expected_revision` | Approved prior revision, supplied as an exact decimal string over PostgREST |
| `p_intent` | `post_native` or `import_ocf` |
| `p_review_sha256`, `p_batch_sha256` | Both approved digests as 64 lowercase hex characters |
| `p_validated_objects` | Exact validated ordered OCF array, or omitted for receipt recovery |

The operation checks the caller's exact admin grant before entering the company lock queue. Under
the company lock it checks and locks that grant, binds the approval and proposal to every supplied
identifier and digest, and hashes the submitted OCF batch with the [storage digest](equity-storage.md#approval-and-batch-identity).
For a fresh posting it also checks the current head, locks and checks the original proposer's
grant, and rechecks each exact evidence version in the current nonprivileged Equity catalog.
The posting retains its link to the approved request and its immutable evidence. Authorized
Equity readers can retrieve [the transaction's instrument and consent versions](equity-transaction-sources.md).

The company lock serializes the projected [reader limits](equity-reading.md). The existing and
incoming rows together must fit within 5,000 rows and 16 MiB of decoded page JSON. The byte check
uses PostgreSQL's JSON row encoding for the full read projection, including duplicated OCF IDs,
escaping and UTF-8, plus a conservative allowance for array punctuation across 250-row pages.
Incoming JSON number tokens must represent exact safe integers. OCF decimals retain their string
representation. IDs must be unique within the tenant.

The journal reserves the request and approval IDs as part of writing the next revision. The
complete batch, journal, Equity history event and audit record commit together. History and audit
record the posting identity, approver and timestamp. The history event also records the resulting
revision. Both carry metadata only.

The scalar JSON reply is the execution receipt defined in [Equity worker commands and receipts](equity-wire.md#digests-and-receipts).
The worker validates it, confirms that it matches the command, and wraps it as the
`execute_approved` response after the RPC transaction has committed.

## Receipt recovery

For an uncertain outcome, call the RPC with the same command identity and omit
`p_validated_objects`. This retrieves only a matching, already committed receipt, without
consuming an outstanding approval. Retrying with the same validated array also returns the
same receipt if the first execution committed. The receipt retains the original posting ID,
timestamp and resulting revision even after later postings. The original approver must still
hold the exact approval grant. The proposer's later grant changes do not affect a committed
receipt. An unconsumed approval requires current authority, current evidence, the approved head
and the exact validated batch before it can post.

| SQLSTATE | Meaning |
| --- | --- |
| `22023` | Invalid posting input or unsupported JSON numeric token |
| `25000` | Transaction isolation must be READ COMMITTED |
| `42501` | Execution privilege or current grant unavailable |
| `P0002` | Exact approval, batch, evidence, revision or committed receipt unavailable |
| `23505` | OCF ID already used in the company ledger |
| `54000` | The projected ledger exceeds a reader capacity limit |
| `P0001` | Posting, history or audit storage failed and rolled back |

This migration uses existing PostgreSQL 17 and Supabase PostgREST APIs. It adds no dependencies or
configuration and is licensed under AGPL-3.0-or-later. Run
`bash scripts/db/equity_posting_races.sh` with the local Supabase Postgres `17.12.0.006` Docker
image to test concurrent execution in a disposable network-isolated database.
