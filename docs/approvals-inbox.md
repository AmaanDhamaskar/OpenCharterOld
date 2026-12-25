# Approvals inbox

A user with Compliance access can propose closure for an open manual obligation.
Choose the evidence document and version, review the proposed effect and submit.
The assistant returns a pending proposal. A current administrator in the active
company can open the Approvals tab in the Inbox to review it.

A review shows the proposer ID, obligation revision, exact evidence version and
expiry. The obligation link opens the current Compliance record. The evidence
link opens the reviewed version in the scoped Vault. Both destinations verify
current access. Opening a review records a review receipt. Approve, Edit and
Reject each require an explicit confirmation.

- **Approve** records authorization for the worker. An execution receipt
  separately confirms that the obligation was completed with the approved evidence.
- **Edit** records a replacement proposal with a different evidence selection.
  Open the replacement to create a fresh review before making another decision.
- **Reject** records the decision and leaves the obligation open.

Use **Check recorded outcome** after a lost response or while an approval awaits
execution. The check reads the receipt for the same review and sends no decision.
It can confirm a recorded rejection, edit, approval or execution. Expiry means
the approval window ended before execution. An unavailable result leaves the
outcome unconfirmed. Keep the review open to check its receipt again. Leaving the
inbox discards the displayed review and confirmation controls. Browser history
returns to a fresh queue that checks current access.

The inbox uses the existing [approval server](agent-approval-server.md) and
[worker polling configuration](agent-polling.md). The browser test enables the
production poller for the disposable assistant fixture company and uses the
existing mocked provider. The walkthrough exercises the production proposal
graph, continuation and closure with fictional records. It checks denial,
stale review, lost response recovery, the separate replacement review and the
single committed execution. Run `pnpm test:e2e` for the isolated browser suite.

There are no new dependencies. The repository is licensed AGPL-3.0-or-later.
