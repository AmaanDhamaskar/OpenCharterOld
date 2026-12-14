# Workspace history presentation

Use `describeHistorySnapshot(history)` and `describeHistoryEvent(event)` from
`apps/web/lib/history/presentation.ts` in the authenticated T22 server page. Pass the server-held
result of `readWorkspaceHistory` or an event from that result's `timeline`. The reader validates
input, rechecks access and reconstructs the state. The presentation module performs no I/O.

The snapshot carries the UTC cutoff, workspace, company record when applicable, documents with
immutable versions, and manual obligations in the Compliance workspace. A null family means it
is outside the selected scope. A missing profile is null. Empty collections are arrays. Registered
agents and appointees use the recorded directory names at the same cutoff and retain their exact
IDs. When there is no corresponding directory entry, their references show the recorded ID.

Each version includes its upload receipt and the extraction and human decision metadata recorded
through the cutoff. `pendingProposalCount` is null without a published extraction and zero when no
proposals remain pending. A new version has its own extraction and decisions. A review decision retains
its exact action, zero-based proposal index, event and record IDs, actor, instant and source
version. The displayed proposal number starts at one.

An event carries its title, actor ID, event and record IDs, recorded time, access label, exact
source pair when recorded, and before and after values for changed display fields. A source-only
appointment correction can have an empty `changes` array. Event comparisons use recorded field
values and references, so a later directory name cannot replace an earlier one. Values carry
plain `text` and a `kind` that distinguishes a missing field, an explicit null and an empty tag
list. Snapshot `fields` use `{ label, value }`. Event `changes` use `{ label, before, after }`.
Date and instant values also carry ISO strings. Civil dates have no time zone. Instants
retain six fractional digits and use UTC. A version reference carries a parent document ID when
recorded.

Render display values as escaped text, including any URL text in a manual source citation. For
explicit event selections, match the recorded IDs to verified links returned by T72 for the current
authorized caller. The presentation data carries allowlisted fields and identifiers. It excludes
raw payloads, documents, proposal and reviewed values, and diagnostics.
[Authorized history and source resolution](workspace-history.md)

This internal interface uses the existing Node.js 24 runtime and `server-only` 0.0.1 (MIT). It
adds no configuration, dependencies or licences.
