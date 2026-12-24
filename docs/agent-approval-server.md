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
  effect, originating actor, grant and run, obligation and revision, evidence
  document and version, proposal and expiry times, and reviewer grant. Keep the
  entire snapshot until the administrator chooses a decision. Resource IDs are
  inert selectors. Open the referenced obligation or evidence through its
  authorized reader.

## Decide and recover

Pass that snapshot and an explicit `command` to
`decideAgentApproval({ review, command })`. The command is
`{ decision: "approve" }`, `{ decision: "reject" }`, or
`{ decision: "edit", evidence_document_id, evidence_document_version_id }`.
An edit requires a different evidence pair and creates a new pending action.
Open a separate review before deciding the replacement.

The server uses `read_agent_action_receipt` from migration 04820 to compare the
entire submitted snapshot with the original T14 review before deciding or
returning any outcome. T14 locks and rechecks authority and the resources when
writing the decision. A separate receipt request checks the exact review,
committed decision ID, actor, choice and time before reporting success.

Call `recoverAgentApproval({ review, command, decisionId })` after an uncertain
response. Supply the decision ID when known. Recovery reads the original review
and never submits a decision. Every edit receipt links the replacement to the
original action and decision and matches the requested evidence document and
version. Recovery works after the replacement is independently rejected,
executed or expired while both evidence versions remain eligible. A failed link
or evidence check returns unavailable.

- `pending` means the exact review is still eligible and no decision was
  visible in the receipt snapshot.
- `approved` confirms an approval. Execution has its own receipt.
- `executed` confirms a committed execution for the exact approval.
- `rejected` confirms a committed rejection.
- `superseded` confirms a committed edit of the original action. The replacement
  reference is backed by the authorized receipt for the selected evidence.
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
