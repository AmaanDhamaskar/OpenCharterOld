# Equity worker commands and receipts

The authenticated web server and private worker share the Equity wire contract in
`@opencharter/core`. The web server sends the existing user bearer separately in the private
transport. Commands and receipts carry identifiers, operation metadata and digests. Proposal
commands also carry the source bytes and evidence links. Keep commands, receipts and validation
details out of URLs and logs. [M2-T26](tasks/M2/M2-T26-equity-transport.md) owns the worker
receiver and [M2-T57](tasks/M2/M2-T57-equity-client.md) owns the server caller.

## Commands

All fields are required. Every command includes `command`, `intent`, `company_id`, `actor_id`,
`membership_id`, `membership_updated_at` and `expected_revision`.

| `command` | `intent` | Additional fields |
| --- | --- | --- |
| `propose_native` | `post_native` | `submission_id`, `submission_sha256`, `objects_base64url`, `evidence` |
| `propose_import` | `import_ocf` | `submission_id`, `submission_sha256`, `files`, `evidence` |
| `execute_approved` | `post_native` or `import_ocf` | `request_id`, `decision_id`, `review_sha256`, `batch_sha256` |

UUIDs use lowercase hyphenated spelling. `expected_revision` is a decimal string between `0`
and `9223372036854775806` inclusive. Revisions use canonical spelling without leading zeroes.
Timestamps use UTC PostgreSQL JSON spelling, `YYYY-MM-DDTHH:MM:SS[.fraction]+00:00`. Include up to
six fractional digits and omit trailing fractional zeroes. Canonicalize UTC strings directly
when needed so the exact grant version survives. A JavaScript `Date` preserves milliseconds and
would lose the last three microsecond digits. SHA-256 values use 64 lowercase hexadecimal
characters.

Use compact JSON as emitted by `JSON.stringify`, encoded as UTF-8. Object field order can vary.
The byte parsers bound outer JSON nesting and structural punctuation outside strings before
parsing. The command allows a nesting depth of three, including the outer object, and up to
74,072 opening braces, opening brackets, colons and commas combined. The response allows a depth
of two and up to 32 such characters combined. The byte parsers reject a BOM, invalid UTF-8,
duplicate members, alternate JSON escapes and extra whitespace. Every schema rejects unexpected
fields, including added credentials, approval flags and partial receipts. `equityCommandSchema`
and `equityResponseSchema` validate decoded shape. Use `parseEquityCommand` and
`parseEquityResponse` at the byte boundary for message limits and ambiguity checks.
`parseEquityCommand` also verifies the proposal submission digest.
The transport applies its byte limit while reading the body and relays failures with a fixed
error. Keep bearer credentials in the transport only.

Compare the parsed request with independent trusted state using `matchesEquityCommandContext`.
Bind the requested operation to the chosen handler and verify the authenticated company, user
and exact current grant. Enforce [T04 permissions](equity-access.md) and use an authoritative
expected head for a new proposal or posting. Every decision is recorded separately by an
[authenticated administrator](equity-approvals.md). For `execute_approved`, the caller is the
deciding administrator. [M2-T48](tasks/M2/M2-T48-proposal-read.md) reloads the exact approved
company, request, review digest, decision and prior revision with the deciding administrator and
current grant. Compare the loaded intent and batch digest too. Before posting,
[M2-T23](tasks/M2/M2-T23-atomic-posting.md) rechecks the recorded decision, authority, revision
and validated batch under the posting lock. Handle an uncertain execution by retrieving an
existing authoritative posting result under the allowed retry rules.

## Source bytes and evidence

`objects_base64url` contains the complete UTF-8 native batch JSON array. An import carries
`files`, an array of `{name, bytes_base64url}` entries for the manifest and every supplied sibling
file. Each name is a flat ASCII basename of at most 128 characters. It consists of dot-separated
segments, each beginning with an ASCII letter or digit and containing only ASCII letters, digits,
underscores or hyphens. The first segment cannot be `CON`, `PRN`, `AUX`, `NUL`, `COM0`–`COM9` or
`LPT0`–`LPT9`, regardless of case. Extensions are optional and names must be unique ignoring case.
Preserve exact names and array order for the offline package decoder.

Source frames use unpadded Base64url with a nonempty decoded body and zero unused tail bits.
The schemas never decode or reserialize OCF JSON. After validating the envelope, pass the
decoded bytes directly to the authoritative worker decoder. This preserves original number
tokens, file contents and encoding errors for verification. The worker checks official schemas,
package integrity, object references and resulting state. Import context, including the verified
package digest, comes from the worker's examination of the source files.

`evidence` is an ordered array of exact links whose fields are `transaction_id`, `kind`,
`document_id` and `document_version_id`. An empty array is valid. `kind` is `instrument` or
`consent`, with at most one of each kind per literal transaction ID. Transaction IDs preserve
case, whitespace and Unicode. They are limited to 16,384 UTF-16 code units and exclude NUL and
unpaired surrogates. The worker verifies a link's transaction belongs to the batch and that its
exact document version is authorized for this company. Corporate consent and the administrator's
decision have separate records. [T47 proposal storage](equity-proposals.md)

| Limit | Maximum |
| --- | --- |
| Uncompressed command and success response body | 24 MiB and 4 KiB, respectively |
| Decoded native batch or individual decoded import file | 8 MiB |
| Decoded import files combined | 16 MiB |
| Import file count, including the manifest | 64 |
| Evidence | 8,192 links and 2 MiB of UTF-8 PostgreSQL JSONB text |
| Validated proposal batch, enforced after decoding | 4,096 objects and 8 MiB of UTF-8 PostgreSQL JSONB text |
| Validated import context, enforced after decoding | 64 KiB of UTF-8 PostgreSQL JSONB text |

Apply the tighter of the wire limits, offline decoders and applicable storage limits. JSONB
normalizes input, so raw framing limits alone cannot prove the validated batch fits T47.

## Digests and receipts

`equitySubmissionSha256` computes SHA-256 using the platform Web Crypto API over UTF-8 bytes
of the compact JSON array below. `source` is the native Base64url string or the ordered import
array of `[name, bytes_base64url]` pairs. `links` holds ordered
`[transaction_id, kind, document_id, document_version_id]` tuples.

```text
["opencharter.equity.submission.v1", command, intent, company_id, actor_id,
 membership_id, membership_updated_at, expected_revision, submission_id, source, links]
```

The proposal reply carries the original `command`, the verified `submission_sha256`, and a
`receipt` with the exact T47 fields. Those fields are `company_id`, `request_id` (the assigned
proposal UUID), `submission_id`, `actor_id`, `membership_id`, `membership_updated_at`, `intent`,
`expected_revision`, `proposed_at`, `batch_sha256` and `review_sha256`. The wire submission digest
binds the original transmitted source and the exact submission inputs. T47 generates the separate
batch and review digests from the validated proposal. The receipt acknowledges a request for
review. Reuse the same `submission_id` and exact inputs for a retry of that logical submission.
[T47 receipt and retry semantics](equity-proposals.md#identity-and-retries)

An `execute_approved` reply carries `command` and a `receipt` with `company_id`, `actor_id`,
`membership_id`, `membership_updated_at`, `intent`, `expected_revision`, `request_id`, `decision_id`,
`review_sha256` and `batch_sha256`. T23 supplies `posting_id`, `posted_at` and `ledger_revision`
from the committed posting. `ledger_revision` equals the expected prior revision plus one and is
a decimal string between `1` and `9223372036854775807` inclusive. The wire `decision_id`
corresponds to the posting journal's `approval_id`.
Authorized recovery of an already committed posting returns the original posting ID, timestamp
and resulting revision. The resulting revision is the revision of that posting even if the
ledger later advances. [T06 posting identity](equity-storage.md#approval-and-batch-identity)

After validating a reply, call `matchesEquityResponse` with the exact command sent. It checks
operation, company, actor, exact grant and prior revision, plus the submission ID and wire digest
for proposals or request ID, decision ID and both stored digests for execution. A success receipt
contains only metadata and digests. Treat missing, invalid or mismatched replies as uncertain
outcomes and resolve from authoritative state before an additional execution attempt.

The contract uses the existing Zod 4.6.7 dependency (MIT) and Node 24 platform APIs. It adds no
runtime configuration. The application contract and implementation are AGPL-3.0-or-later.
