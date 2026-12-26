# Workspace findings inbox

Select Findings in the company Inbox, then choose Equity or Compliance.
Each workspace also links to its own findings. Approvals continue to open
in the company Inbox. The findings page loads at most 25 eligible records
at a time using the exact scoped cursor. Refresh findings returns to the first
page and checks the current signed-in session and workspace grant again.

The inbox shows the severity, recorded deadline when known, last detection,
source record, finding version and suggested next step. Findings belong to the
workspace and have no assigned individual owner. An obligation link opens the
exact manual obligation. An Equity link uses the verified Equity reader to open
the exact posted transaction under current access. It shows the OCF identifier,
ledger row ID, posting revision and line, and the posted OCF record. If the
filing includes eligible instrument evidence, the Vault link opens the exact
document version through its own authorized reader.
If a source is removed or access changes, the destination rechecks access and
the next inbox read filters the finding. The inbox displays the deterministic
next step as text. Sweep explanations remain in the encrypted run journal.

Admins and scoped members can dismiss findings. Finance can dismiss in
Compliance and read in Equity. Counsel can read in Equity. Choose a reason
and explicitly confirm the displayed material version. The append-only
audit records the selected reason, actor, finding version and time.
A confirmed dismissal shows the recorded reason. The page refreshes after
any attempted dismissal. An equivalent rerun retains the dismissal and a
material change reopens the finding.
Approving an action and completing an obligation use their own workflows.

The inbox uses the existing [finding server](finding-server.md) configuration
and its Data API commit-mode requirement. Findings are produced through the
existing [sweep enrollment](sweep-enrollment.md), [event dispatch](sweep-events.md)
and [worker](sweep-worker.md). The signed browser fixture uses a disposable
local project and the assistant fixture company with a 7-day UTC lead window.
The worker runs without a live model.

The Compliance and Equity sweep cases register after the closure cases in
`closure-proposal.vault-worker.spec.ts`. Playwright runs these cases in file
order so closure writes cannot join the targeted Compliance batch. Other test
files run in parallel. Findings pagination uses a separate company in
`findings.spec.ts`. T50 browser cases that write records for the same poller
company should register in the same ordered file or use an isolated fixture.

No dependencies or environment variables are added. OpenCharter uses
AGPL-3.0-or-later. React and Zod are MIT licensed.
