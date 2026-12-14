# Authorized extraction reads and search candidates

The worker calls these PostgreSQL 17 RPCs with `service_role` after verifying the user's session.
The T31 client takes `p_company_id` and `p_actor_id` from the T07 verified identity. Both are UUIDs.
Every call rechecks the actor's current membership and workspace scope.
All four RPCs exclude privileged sources for every role. The uploader and job lease have no
role in authorizing these reads. Migration `20261201001600` adds no dependency, licence change or
configuration setting. [Vault access](decisions/0007-record-vault.md)

## Review and search RPCs

| RPC | Named arguments after `p_company_id` and `p_actor_id` | JSON fields |
| --- | --- | --- |
| `get_document_extraction_status` | `p_document_id`, `p_version_id` (UUIDs) | `company_id`, `document_id`, `document_version_id`, `is_current` (boolean), `status`, `page_count`, `proposal_count`, `has_pdf` (boolean). |
| `read_document_extraction_derivative` | `p_document_id`, `p_version_id` (UUIDs), `p_purpose` (`review` or `search`), `p_derivative` (`text`, `suggestions` or `pdf`) | `company_id`, `document_id`, `document_version_id`, `derivative`, `encrypted_payload`, `wrapped_key`, `page_count`, `text_status` (`text` or `scanned`). Also `proposal_count` for `review` or `title` for `search`. |
| `read_document_term_decisions` | `p_document_id`, `p_version_id` (UUIDs) | `company_id`, `document_id`, `document_version_id`, `wrapped_key`, `decisions`. Each array entry contains `decision_id`, `proposal_index`, `action`, `actor_id`, `created_at` and `decision_envelope`. |
| `list_document_search_candidates` | `p_after_document_id` (UUID or `null`), `p_limit` (integer, 1–100) | `company_id`, `items` (array of `document_id` and `document_version_id` UUIDs), `next_after_document_id` (UUID or `null`). |

For T14, `status` is `queued` for queued and running work, `failed` after terminal failure,
`unavailable` for an authorized version without a usable job or result, `empty` for a successfully
processed scanned source, and `ready` for a successfully processed text source. Counts are
`null` until a result is available. A `ready` source can have zero proposals. `has_pdf` reports
whether an Office PDF derivative is stored. `is_current` describes the head at the time of the
status read. The decision write independently checks the head and write authority.

T14 can read exact historical versions for citations. Supply only the needed derivative and
open it under its matching encryption purpose. Each response has one derivative envelope with
at most 8 MiB of ciphertext before Base64url encoding. The separate decision read returns the
whole array in ascending `proposal_index` order, including dismissals. An eligible version with
no decisions returns `[]`. The array has at most 128 envelopes, each with up to 16 KiB of ciphertext.
`created_at` uses ISO 8601 in UTC (`+00:00`) with PostgreSQL's microsecond precision, regardless
of session timezone. `actor_id` within a decision is the reviewer who made it. Use it with the
decision ID, proposal index and action to authenticate the decision. Status and search listing
carry no timestamps. [Decision encryption](decisions/0011-term-decisions.md)

The [term review wire contract](term-review-wire.md) defines the shared schemas for the separate
user-facing T14 and T63 boundary.

For T15, send a `null` cursor for the first page and pass `next_after_document_id` back unchanged
for the next page. Stop at a `null` next cursor. Pages are ordered by document UUID ascending.
The query selects only readable, successfully processed text at the current head and uses one
eligible lookahead row to determine whether paging can continue. A newer queued, failed or
scanned version makes the prior version ineligible. The cursor is a position in the current
eligible set, which can change between requests. An empty page has `items: []` and a `null`
next cursor. Read each candidate separately with `p_purpose` set to `search` and `p_derivative`
set to `text`. That call checks the exact version is still the head before releasing its title
and encrypted text. Skip candidates that return `P0002`. Historical citations use the `review`
purpose on their exact versions.

## Worker client for T14 and T15

T53 supplies `createReviewRpc(rpc)` in `apps/worker/src/documents/review-rpc.ts`. Pass the configured
[T31 client](vault-rpc.md) at worker setup. Each method takes the verified T07 identity first and
the handler's abort signal last. The version argument contains `p_document_id` and `p_version_id`.
The page argument contains `p_after_document_id` and `p_limit`.

| Caller | Methods |
| --- | --- |
| T14 | `getStatus(identity, version, signal)`, `readReviewDerivative(identity, version, derivative, signal)`, `readDecisions(identity, version, signal)`, `recordDecision(identity, decision, signal)` |
| T15 | `listSearchCandidates(identity, page, signal)`, `readSearchText(identity, version, signal)` |

The adapter sets the purpose and selects the corresponding strict receipt schema. The review
derivative receipt contains `proposal_count`. PostgreSQL verifies the current head before returning
the search receipt, which contains `title` and requires `text_status: "text"`. The adapter binds
the returned company, document, version and derivative when applicable, and checks page size,
cursor and ordering against the request. Each operation
returns `{ ok: true, data }` with the validated SQL receipt or `{ ok: false, error }` with a T31
failure category. A malformed or mismatched receipt returns `unavailable`. Requests and successful
responses keep the 12 MiB limit, with 64 KiB for error responses. The client makes one attempt per
call. For a decision with an ambiguous outcome, recover through an authorized review read.
[Decision write arguments](term-decisions.md#worker-rpc)

Keep envelopes and wrapped keys inside the worker and authenticate each envelope before validating
or using its plaintext. Use T50 for page and proposal validation. Status and listing return scoped
metadata. Each successful content read appends `vault.document.read` in the same transaction
before releasing its receipt. The audit identifies the company, verified actor, document, version,
purpose and material. Keep payloads and keys out of logs. T53 uses the worker's existing Zod 4.6.7
dependency and adds no configuration settings or licence changes.

## SQLSTATEs

| Code | Meaning |
| --- | --- |
| `22023` | Required input is missing, page size is out of range, or the purpose and derivative combination is invalid. |
| `42501` | Caller lacks the RPC grant or the actor lacks membership in the supplied company. |
| `P0002` | Version or material unavailable. This covers missing, mismatched, out-of-scope and privileged sources, incomplete results, missing derivatives and stale or scanned versions requested for search. |
| `P0001` | The audit insert produced no row. No content receipt is released. |
| `40001` | Serialization failure. Retry in a fresh transaction to recheck access. |

Treat other database failures, including a rejected audit insert, as unavailable. Preserve
T31's error mapping and omit database diagnostics from user-facing failures.
