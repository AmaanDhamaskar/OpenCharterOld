# Submit an Equity proposal for review

The Node.js web server can call `submitEquityProposal(input, signal?)` from
`apps/web/lib/equity/proposal-submission.ts`. Use it for native entry and OCF package import
after the authenticated user asks for review. Read the initial selection with
`readBoundEquityLedger` using the authenticated workspace's company and user. Carry that
same selection into submission, including the exact grant, role, workspace scopes and ledger
revision. The empty ledger has revision `"0"`. [Bound ledger reads](equity-reading.md#carry-an-exact-grant-and-revision-into-a-web-operation)

| Input field | Value |
| --- | --- |
| `selection` | The previous bound ledger selection with `companyId`, `userId`, `membershipId`, `membershipUpdatedAt`, `role`, `workspaceScopes` and `revision` |
| `submissionId` | A lowercase UUID allocated once for the logical submission |
| `evidence` | Ordered exact instrument and consent links with `transaction_id`, `kind`, `document_id` and `document_version_id`. Supply `[]` when no links are available. |
| `kind: "native"` | Supply `bytes`, a `Uint8Array` containing the original UTF-8 native OCF object array. |
| `kind: "import"` | Supply `files`, an ordered array of `{ name, bytes }` with the original name and `Uint8Array` for every OCF package file, including the manifest. |

Keep bytes, names, evidence and selections in the authorized workflow, out of URLs and logs.
The adapter applies the [T56 limits](equity-wire.md#source-bytes-and-evidence) and checks the
native array or the offline package with the pinned OCF v1.2.1 validators. Each source frame
is at most 8 MiB. An import has at most 64 files and 16 MiB total. Evidence has at most 8,192
links and 2 MiB of PostgreSQL JSONB text. Each transaction in the batch can carry one link per
supported kind. The exact link may point to an older authorized vault version. The source
bytes used in the command come from the original input, preserving whitespace, number
tokens, name spelling, and file and link order. The worker checks resulting state,
references and vault authority before recording a proposal. [Worker proposal checks](equity-proposals.md#worker-operation)

The adapter verifies the continuation through the authenticated Equity ledger reader.
An administrator or a member with Equity scope may propose. The T57 client independently
checks the actor, workspace and grant, and requires the same bearer and expiry as the bound
read before dispatch. The command binds the operation, revision, grant, submission ID, source
and evidence with the T56 submission SHA-256. A matching acknowledgement returns
`{ status: "proposed", receipt }`. The receipt identifies the request for human review.
An admin records a separate decision before an approved posting can proceed.
[Human decisions](equity-approvals.md)

## Handle outcomes and retries

`EquityProposalSubmissionError.code` identifies fixed outcomes.

- `invalid_request` covers invalid input, unsupported links and invalid local source frames.
- `changed` means the previous grant or revision failed the bound read. Reload the ledger to
  create a fresh proposal when the user confirms the newly selected state.
- `unauthenticated` and `forbidden` cover missing or changed session and denied authority.
- `cancelled`, `timeout` and `unavailable` are pre-dispatch outcomes. The bound read uses a
  ten-second deadline and the transport uses its own 30-second deadline.
- `uncertain` means dispatch was attempted and the adapter could not verify the result.
  This includes cancellation or timeout after dispatch, transport failures, and malformed or
  mismatched acknowledgements. Show the request as unconfirmed until authorized review
  records establish its outcome.

Retain the original submission UUID, selection, source bytes, exact ordered filenames and
ordered links together in the authorized server workflow before dispatch. After uncertainty,
check the historical receipt for that submission UUID in the original company. If an
explicit repeat is warranted, call the submission adapter with the retained input. Reusing those exact
inputs gives the same T56 command and digest. The worker returns the original receipt only
under its current grant, expected revision and exact proposal rules. The adapter sends at
most one POST per call. Treat an edit or a confirmation against a new selection as a new
logical submission with a new UUID. [Storage retry rules](equity-proposals.md#identity-and-retries)

This server API adds no configuration or dependencies. It uses the existing private worker
origin, Node.js 24, Zod 4.6.7 (MIT), `server-only` 0.0.1 (MIT), and the pinned OCF v1.2.1
schemas under their existing Schema and Documentation License. The application code is
AGPL-3.0-or-later. [Worker connection configuration](equity-client.md)

## Recover a historical submission

Migration `20261201003800` adds `read_equity_proposal_status`.
The server-only helper `recoverEquityProposal(input, signal?)` in
`apps/web/lib/equity/proposal-recovery.ts` looks up one saved lowercase
`submission_id`. Supply `company_id`, `actor_id`, `membership_id` and
`membership_updated_at` from the trusted, authenticated Equity workspace.
Use the exact UTC grant version, including any fractional seconds. If the
original `intent`, `request_id` or `expected_revision` is already known, pass
it to verify it against the receipt. Revisions are canonical decimal strings.

The RPC checks the current active, non-anonymous original proposer and exact
original grant version with proposal rights. The helper verifies the current
workspace and uses the original bearer for both the lookup and the final
workspace-grant check. A confirmed receipt includes the company, submission,
intent, request, original expected revision and factual state.

| State | Recorded facts |
| --- | --- |
| `recorded` | The proposal is recorded, has no decision and its expected revision matches the ledger head. |
| `stale` | The proposal is recorded without a decision and its expected revision differs from the ledger head. |
| `rejected` | An administrator recorded a rejection. |
| `approved` | An administrator recorded an approval and there is no committed posting for that request. |
| `posted` | The exact approved request was committed to the ledger. |

For T32 and subsequent native forms, keep the submission UUID under the
original company and actor before dispatch. After navigation or reload,
confirm that the reference belongs to the authenticated workspace and actor,
then call the helper from the authorized server handler with the current
grant and saved UUID. The current grant must still match the immutable
proposal's grant. A confirmed receipt reconciles the original submission
even after a decision or another posting. Display its factual state and
request ID. A recorded or approved receipt gives no authority to decide or
post, and a stale proposal is not actionable.

Missing, mismatched or unavailable results return `{ status: "unconfirmed" }`.
Keep the original reference and show the outcome as unconfirmed. This lookup
performs no retry or write and reveals no source, evidence or decision actor.
It uses a ten-second deadline and accepts an abort signal. Apply the migration
through the existing Supabase migration workflow. The helper uses the existing
Supabase URL and public key with the authenticated bearer, Node.js 24, Zod
4.6.7 (MIT) and `server-only` 0.0.1 (MIT). It adds no configuration or
dependencies. Application code is AGPL-3.0-or-later.
