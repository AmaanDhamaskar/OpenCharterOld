# Agent approvals server

The server-only functions in `apps/web/lib/agent/approvals` use the signed-in
administrator's verified Supabase access token and active company. Each call
loads the current admin grant by company and actor. The database checks that
grant and the original review session, including on receipt lookup. Membership,
proposal and cursor timestamps retain all six fractional digits.

## List and review

- `listAgentApprovals({ companyId, limit, before })` lists pending closure
  proposals in newest-first order. The default page size is 25 and the maximum
  is 50. Preserve the returned `next` timestamp and action ID together as the
  next page's `before` cursor.
- `reviewAgentApproval({ companyId, actionId })` records one review and reads
  its committed receipt before releasing the snapshot. The snapshot contains the
  effect, originating actor and run, obligation and revision, evidence document
  and version, and expiry. Keep those values and the original review reference
  together until the administrator chooses a decision. Resource IDs are inert
  selectors. Open the referenced obligation or evidence through its authorized
  reader.

## Decide and recover

Pass that snapshot and an explicit `command` to
`decideAgentApproval({ review, command })`. The command is
`{ decision: "approve" }`, `{ decision: "reject" }`, or
`{ decision: "edit", evidence_document_id, evidence_document_version_id }`.
An edit requires a different evidence pair and creates a new pending action.
Open a separate review before deciding the replacement.

The server checks the original review, then uses the exact pending key to compare
the reviewed effect, initiator, inputs, evidence, revision and expiry with the
immutable proposal. T14 locks and rechecks authority and the resources when
writing the decision. A separate T76 request checks the committed decision ID,
actor, choice and time before reporting success.

Call `recoverAgentApproval({ review, command, decisionId })` after an uncertain
response. Supply the decision ID when known. Recovery reads the original review
and never submits a decision. A lost edit response requires a still-pending
replacement with the exact requested evidence. If that replacement cannot be
verified, the recovery result is unavailable.

- `pending` means the exact review is still eligible and no decision was
  visible in the receipt snapshot.
- `approved` confirms an approval. Execution has its own receipt.
- `executed` confirms a committed execution for the exact approval.
- `rejected` confirms a committed rejection.
- `superseded` confirms a committed edit of the original action. The replacement
  reference is returned when its evidence remains accessible.
- `expired` means the approval window elapsed without execution. An earlier
  matching approval may still have a receipt.
- `unavailable` covers a failed authority, proposal or response check, or an
  unconfirmed outcome. A matching committed approval can still be present if
  the obligation or run changed.

The server uses the existing Supabase URL and publishable client key. Database
routines enforce the proposal, decision and read policies. Worker continuation
owns all execution. No new configuration or dependencies are required. The
repository licence is AGPL-3.0-or-later.

[Decision routines](agent-decisions.md) · [Inbox reads](agent-inbox-reads.md) ·
[Worker continuation](agent-decision-jobs.md)
