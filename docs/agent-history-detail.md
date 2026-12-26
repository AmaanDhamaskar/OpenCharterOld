# Render verified interactive run details

T50 can import `AgentHistoryDetailView` from
`apps/web/components/agent/history` and pass the detail as
`<AgentHistoryDetailView detail={detail} />`. Obtain the projection for
the current selection through the authenticated
[web detail read](agent-history-web.md). Mount the view only for that
verified selection.

When the viewer, company, workspace, grant, task or selected run changes,
clear the displayed detail immediately and cancel the outstanding read.
Discard late responses from the old context, including on denial or
sign-out. Keep details out of shared caches. T50 owns navigation,
authorization errors and browser integration.

The view labels the run's observed status separately from tool and action
states. Original commands and selections retain their recorded values.
Assistant results reuse the [read-only output view](assistant-results.md)
for answers, drafts and incomplete answers. Source identifiers appear as
escaped text. Closure history shows action versions in the verified order
with exact evidence, decision and actor IDs, timestamps, replacement IDs
and execution receipts when present. A run can still show Running after
its final undecided replacement expires or its final sibling decision job
is cancelled. Use the action states and receipts to describe what happened.

The view adds no deployment settings, dependencies or licence changes.
OpenCharter uses AGPL-3.0-or-later and the existing React dependency
uses MIT. Rendering tests use fictional projections.
