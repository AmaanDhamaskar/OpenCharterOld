# Workspace finding server

The server-only operations in `apps/web/lib/agent/findings` use the verified
Supabase session and its active company. They resolve the current workspace
grant with the existing interactive authorization helper before calling
[T89](finding-access.md). The database rechecks the exact membership, session
and source eligibility on each call. Grant and receipt timestamps use UTC with
six fractional digits. All calls use the existing Supabase URL and publishable
client key with the signed-in user's bearer.

## List eligible findings

Call `listWorkspaceFindings({ companyId, workspace, limit, after })` for the
`equity` or `compliance` workspace. The default page size is 25 and the
accepted range is 1 to 50. A successful response contains `status: "ok"`,
`findings` and `next`. Pass `next` as `after` to continue in the same company
and workspace. Each page checks the company, workspace, source shape and
strictly increasing IDs after the exclusive cursor. A full page supplies a
cursor and a short page, including an empty page, ends the scan.

The page preserves the material version, exact detection time and source ID
for each finding. Eligible Equity evidence carries the exact Vault document
and version IDs. A finding about unavailable instrument evidence describes
the Equity row and does not supply a Vault reference. Use the existing
authorized readers for the underlying obligation, Equity row and any Vault
content. Finding visibility grants no additional document access.

## Dismiss the selected version

Call `dismissWorkspaceFinding({ companyId, workspace, findingId, version, reason })`
after the user chooses a reason and confirms dismissal of the displayed
material version. The supported choices are `reviewed` and `tracked`. The
database allows admins and scoped members to dismiss in either workspace and
scoped finance operators to dismiss in Compliance. Equity access for counsel
and finance remains read-only.

The server calls the idempotent dismissal operation again in a separate request
with the same verified bearer, grant, finding ID, material version and reason.
It returns `status: "dismissed"` and the receipt when both replies match the
request, including the audited reason, and have the same dismissal timestamp.
If the initial transport loses its reply, the server replays the same selection
once to recover a candidate before confirming it. The replay can commit the
intended dismissal if the first request failed to commit. The audit write occurs
once for the current version.

The confirmation requires the Supabase Data API to run in its standard commit
mode. Keep PostgREST's transaction end set to `commit` and disable request-level
transaction overrides so the replay observes committed database state instead of
returning a receipt from a rolled-back transaction.

Both operations accept an optional abort signal and return
`status: "unavailable"` if authority or validation fails, the reply is
uncertain, or the request is cancelled or times out. An unavailable dismissal
can already have committed. Refresh the page or explicitly retry the same
selection. A missing finding, a conflicting reason, another actor's receipt
and a rolled-back or malformed reply provide no confirmation. Legacy audit
entries without a reason cannot confirm a new choice.

Deploy migration 05240 before the server and ensure the Data API recognizes
the new signature. See [finding access](finding-access.md#dismiss-an-exact-version)
for the database contract and legacy behavior.

No configuration or dependencies are added. The server uses the existing
MIT-licensed Zod dependency and AGPL-3.0-or-later OpenCharter packages.
