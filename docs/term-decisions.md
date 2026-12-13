# Recording a document term decision

Call `record_document_term_decision` only from the worker after an explicit review action from
an authenticated user. The T31 client takes both the company and actor from the T07 verified
identity. SQL rechecks the actor's current membership and vault write scope. Counsel and finance
cannot write decisions for Equity-scoped documents. Privileged versions are ineligible for term
decisions. [Vault access](decisions/0007-record-vault.md)

## Verify and seal the decision

T14 uses the authorized, audited T39 reads to open the current version's immutable pages and
proposal array. Check the stored counts and schema before selecting the exact proposal at the
zero-based index. Derive the proposal and source only from these authenticated results. Check
that the one-based page exists and the zero-based, half-open UTF-16 offsets identify the exact
quote on that page. Preserve the array order and the original `field`, `value`, and `source`
with `page`, `start`, `end`, and `quote`. [Proposal identity](decisions/0011-term-decisions.md)

Generate a UUID for the decision in the worker. Seal a UTF-8 JSON object containing `proposal`
(the complete original proposal) and `reviewedValue` (the original value for `confirm`, the
validated human correction for `correct`, or `null` for `dismiss`). The request from the user
supplies the review action and, for a correction, the replacement value. Limit the replacement
to 512 UTF-16 code units and the serialized UTF-8 payload to 16 KiB. Use the shared T43
`sealDocumentPayload` helper with `DocumentDecisionEncryptionContext`. The context binds
`companyId`, `documentId`, `versionId`, `purpose: "decision"`, `decisionId`, `proposalIndex`,
`action`, and `actorId`. This binds the original evidence and reviewed value to the actor and
decision. [Envelope format](decisions/0008-document-encryption.md)

## Worker RPC

The RPC uses PostgreSQL 17 and is callable only by `service_role`. It adds no dependencies,
licence changes or configuration.

| Named arguments | Source |
| --- | --- |
| `p_company_id`, `p_actor_id` (UUIDs) | Company and user from the T07 verified identity. |
| `p_document_id`, `p_version_id` (UUIDs) | Exact authorized document and reviewed version. |
| `p_decision_id` (UUID) | Worker-generated, unique within the company. |
| `p_proposal_index` (integer) | Exact index in the immutable T38 proposal array, from 0 through 127 and strictly below the stored proposal count. |
| `p_action` (text) | `confirm`, `correct`, or `dismiss`. |
| `p_decision_envelope` (JSON) | T43 envelope containing the verified proposal and reviewed value. SQL checks canonical framing and a ciphertext length of 3 through 16,384 bytes (16 KiB). The worker verifies the plaintext, authentication and source span. |

The JSON receipt contains `company_id`, `document_id`, `document_version_id`, `decision_id`,
`proposal_index`, `action`, `actor_id`, and `created_at` (UTC).

T14 calls `recordDecision(identity, decision, signal)` on the T53 worker adapter. The `decision`
argument contains the six request fields for the document, version, decision, proposal index,
action and envelope. T31 supplies the tenant and actor from the verified identity. The adapter
checks the receipt against the exact decision and actor and keeps the ciphertext limit at 16 KiB.
[Worker review client](extraction-reads.md#worker-client-for-t14-and-t15)

- `22023` means invalid arguments or envelope framing.
- `P0002` means the proposal is unavailable. This covers denied or revoked access, mismatched
  identity, a superseding version, unfinished extraction, or an absent index.
- `23505` means the proposal already has a decision or the UUID already exists in the company.
  This includes an identical replay. Repeated delivery has no additional effect. After an
  ambiguous response, use the authorized review read to recover the stored status.
- `40001` means retry in a fresh transaction and recheck the requested version and authorization.

The RPC locks the authorized document against version appends before rechecking the head and
the successful extraction result. A unique constraint allows one decision per company,
document, version and proposal index, including dismissals. A new version starts with its own
proposal identities. The write records a review decision only. Any ledger change requires its
own approval workflow.

The decision, `vault.document.term_decided` event and `vault.document.term_decided` audit entry
commit together. All three use the same actor and time. The event identifies the source version
and decision, with `pending` as the previous state and the action and index as the recorded state.
It follows the source document's workspace scope. The tenant-admin audit entry identifies the
document, version and decision. The receipt, event and audit entry contain only identifiers,
review state and time. Keep encrypted envelopes and plaintext evidence out of logs.

`document_term_decisions` is append-only and has a foreign key to the exact immutable T38
extraction result. The table retains historical decisions after a version append or membership
change. All application roles, including the worker service role, lack direct access. T39 owns
authorized, audited reads of the decision envelope and original evidence under current source
permissions.

## Local database checks

The rollback suite tests direct grants, all four RLS policies, scoped decision writes,
malformed inputs, replays, stale versions and atomic failure of the event or audit append.
Run `bash scripts/db/term_decision_races.sh` with the local Supabase database container running
to verify simultaneous decisions and a version append racing a decision. That script uses an
isolated PostgreSQL cluster with Unix-socket access and removes the cluster after the tests.
