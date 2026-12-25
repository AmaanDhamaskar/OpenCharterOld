# Agent run history

Select Agent run history under Personal in the signed-in workspace. Choose a
workspace to see runs you started under the current company and exact original
grant. Results are ordered newest first. Use Older runs to continue from the
last verified row. Select a run to read its recorded inputs, tools, evidence,
results and decisions. An interrupted run can show only its verified status.
Closure decisions and execution receipts have their own state and provenance.

Opening, refreshing or restoring a selection reads it again. The page clears
the previous result when leaving the selection or hiding the tab. A changed
grant can withhold previous runs even after the same workspace is added again.
The original initiator and current grant must match. Each detail read also
checks that the sources are currently eligible and records the sensitive read.
After the web session and grant recheck, the worker verifies the release again
with the same viewer and grant. History is shown when the two verified
projections agree. Source and result text are inert.

Use the [private worker deployment and gateway checks](agent-history-worker.md)
before enabling the [web history transport](agent-history-web.md). The web
server and private worker use their existing broker secret and origin along
with `WEB_AGENT_HISTORY_ENABLED=1` and `WORKER_AGENT_HISTORY_ENABLED=1`. Keep the
worker private and the history path out of shared caches. The isolated signed
browser suite enables the route after its disposable gateway verifies committed
history audits. The suite uses fictional records and no live provider.

OpenCharter uses AGPL-3.0-or-later. Existing React and Zod dependencies use MIT.
This change adds no dependencies.
