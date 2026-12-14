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
check the authorized review record for that submission UUID in the original company. If an
explicit repeat is warranted, call the adapter with the retained input. Reusing those exact
inputs gives the same T56 command and digest. The worker returns the original receipt only
under its current grant, expected revision and exact proposal rules. The adapter sends at
most one POST per call. Treat an edit or a confirmation against a new selection as a new
logical submission with a new UUID. [Storage retry rules](equity-proposals.md#identity-and-retries)

This server API adds no configuration or dependencies. It uses the existing private worker
origin, Node.js 24, Zod 4.6.7 (MIT), `server-only` 0.0.1 (MIT), and the pinned OCF v1.2.1
schemas under their existing Schema and Documentation License. The application code is
AGPL-3.0-or-later. [Worker connection configuration](equity-client.md)
