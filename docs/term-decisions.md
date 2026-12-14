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

T14 generates the decision UUID and builds `DocumentDecisionEncryptionContext` from the verified
identity, authorized version and requested review. The context binds `companyId`, `documentId`,
`versionId`, `purpose: "decision"`, `decisionId`, `proposalIndex`, `action`, and `actorId`.
Use the internal functions in `apps/worker/src/documents/term-decision-payloads.ts` after T50
has verified the immutable pages and ordered proposal array for that exact version.
[Envelope format](decisions/0008-document-encryption.md)

- `sealTermDecisionPayload(companyKey, context, proposals, review)` takes `{ action: "confirm" }`,
  `{ action: "correct", correction }`, or `{ action: "dismiss" }`. The two actions supplied by
  the context and the review must agree. The helper selects the original proposal only by the
  context index and stores it in `proposal`. It stores the exact suggested value, the supplied
  correction, or `null` in `reviewedValue`, respectively.
- `openTermDecisionPayload(companyKey, context, proposals, envelope)` uses the context from the
  authorized, audited decision receipt. Use the original decision actor in the context. T14 uses
  the requesting user's current authority to retrieve the receipt and exact version evidence,
  including for historical versions. Opening authenticates the envelope with T43, requires strict
  UTF-8 JSON with unique member names, and verifies the action's value and every proposal field
  and source locator against that version's verified proposal at the context index. Locator
  numbers must represent exact integers. Offsets of `-0` and `0` identify the same position.

T14 owns authority, auditing, source verification and the RPC calls. The helpers clear the
plaintext buffers they allocate or receive from T43 and return fixed errors without source
content or parser diagnostics. T14 owns the company key and clears it in a `finally` block.
This internal API uses the worker's existing Node.js 24 runtime, T43 and Zod 4.6.7 (MIT).

### Correction formats for T17

Supply a nonblank string of at most 512 UTF-16 code units. A supplementary character takes
two units. Text fields accept well-formed Unicode and preserve the submitted text exactly.
Whitespace, control characters and default-ignorable characters alone count as blank.

| Fields | Accepted correction |
| --- | --- |
| `effectiveDate`, `executionDate`, `expirationDate`, `renewalDate` | A valid Gregorian date as `YYYY-MM-DD`, with year 0001 through 9999. |
| `amount`, `liabilityCap`, `valuationCap` | `USD`, `EUR`, `GBP`, `CAD`, `AUD`, or `JPY`, one ASCII space, and a decimal as a string. Use up to 24 integer digits and up to 12 fractional digits. An ASCII minus sign is optional. Use `0` or an integer without leading zeros, no digit grouping and no exponent. The worker preserves all digits, including trailing fractional zeros. |
| `party`, `governingLaw`, `noticePeriod`, `renewal`, `termination`, `assignment`, `discount` | Nonblank text. |

The original quote, suggested value and reviewed value each have a 512 UTF-16 unit limit. The
serialized UTF-8 decision payload has a 16 KiB limit. Render all values as plain text and use
`proposal.source` for the exact citation and highlight.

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
to verify simultaneous decisions and a version append racing a decision. The script uses the
local Docker socket at `/var/run/docker.sock`. It applies each migration in its own transaction
before loading synthetic fixtures in a disposable PostgreSQL cluster with private Unix-socket
access. It removes the cluster on exit.
