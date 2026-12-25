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

- **Approve** records authorization for the worker. The inbox shows execution as
  unconfirmed until an execution receipt confirms completion with the approved
  evidence.
- **Edit** records a replacement proposal with a different evidence selection.
  Open the replacement to create a fresh review before making another decision.
- **Reject** records the decision and leaves the obligation open.

Keep the review open and use **Check recorded outcome** after a lost response,
after approval or after expiry. The check reads the same review's receipts. An
expiry result means the approval window ended.
A closure that passed its deadline check before expiry can commit afterward and
appear in a later receipt. An unavailable result leaves the outcome unconfirmed
and hides the review details until an authorized receipt returns.

**Older proposals** opens an older page. If it is empty, use **Refresh
approvals** to return to the newest proposals. Leaving the inbox discards the displayed
review and confirmation controls. Browser history returns to a fresh queue that
checks current access.

The inbox uses the existing [approval server](agent-approval-server.md) and
[worker polling configuration](agent-polling.md). The browser test enables the
production poller for the disposable assistant fixture company and uses the
existing mocked provider. The walkthrough exercises the production proposal
graph, continuation and closure with fictional records. It checks denial,
stale review, lost response recovery, the separate replacement review, the
single committed execution and an empty older page after a full page of 25
proposals. The browser test holds a denied recovery response and checks that
the details stay hidden. It delivers an expiry snapshot before reading the
worker's committed execution receipt from the same review. Run `pnpm test:e2e`
for the isolated browser suite.

There are no new dependencies. The repository is licensed AGPL-3.0-or-later.
