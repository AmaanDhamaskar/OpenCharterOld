# Workspace finding access

Migration 04810 exposes the active Equity and Compliance findings stored by
[T32](agent-findings.md). Use the signed-in user's Supabase access token, company ID,
actor ID, membership ID and exact membership timestamp. Preserve the timestamp's
full microsecond precision. The database checks the current account, session and grant
on every call.

- Admins can list and dismiss in both workspaces. Members can list and dismiss in each
  assigned workspace.
- Finance can list and dismiss with Compliance scope and can list with Equity scope.
  Counsel can list with Equity scope.
- Advisors, guests, anonymous callers and the service role cannot call these operations
  successfully. Worker filing stays on the existing service RPCs.

## List a page

Call `list_workspace_findings` with `p_workspace_scope` and a `p_limit` from 1 to 50.
The default is 25. Omit `p_after_finding_id` on the first call. For the next page
pass the last returned `finding_id` as the exclusive cursor. Keep the same company
and workspace. The order is ascending by ID and remains stable when existing
findings are refreshed. Each page uses a fresh snapshot. Changes to findings or
their sources may affect later pages. A short page ends the scan.

Rows contain the finding ID and material version, its kind, source ID, deadline
when known, severity, proposed next step and last detection time. The source ID
identifies an open manual obligation or an authorized posted Equity row. Equity
findings with current eligible Vault evidence supply exact document and version IDs.
An unavailable instrument finding describes its Equity row and carries no Vault
link. Read source details and document content through the existing authorized
readers. [Vault access](vault-rpc.md)

An edited or closed obligation can invalidate a finding. A title edit needs a
verified rerun to refresh the source revision and retains the material version.
An instrument citation requires the same current nonprivileged Equity document
version and the existing sweep media allowlist. Term findings require an exact match
between the current ordered review manifest and the manifest verified under the
filing's document lock. The manifest includes review dismissals and applies
independently of decision timestamps and the cited decisions that determine the
material version. A new decision withdraws the finding until it is refiled. Term
findings filed before migration 04810 need a new filing ID to establish freshness.
Worker receipt lookup also requires the manifest recorded with that filing. The
page filters inaccessible findings before applying its limit and returns no total
count.

## Dismiss an exact version

Call `dismiss_workspace_finding` with the same company, actor, grant and workspace,
plus the displayed `p_finding_id`, material `p_version` and selected `p_reason`.
Pass `reviewed` for Reviewed the evidence or `tracked` for Tracked elsewhere.
Dismissal locks the source before the finding, then rechecks the source and
live authority. The first dismissal writes exactly one append-only
`agent.finding.dismissed` audit row with the workspace, version and reason.
The receipt binds the company, workspace, finding and material version to the
dismissing actor, timestamp and audited reason. A retry by the same actor with
the same reason returns that receipt while the exact version, eligible source
and authority remain current.

Treat `P0002` as an unavailable finding and refresh the page. This covers a missing
or foreign finding, an obsolete version, ineligible evidence and a dismissal
already recorded by another actor, with a different reason or before reasons
were audited. `42501` means current authority is unavailable. An absent or
invalid reason passed to the new signature fails with `22023`.
An unchanged rerun preserves dismissal. A material change reopens the finding at
a new version. Dismissal writes the finding and audit only. Obligation completion
and effect approval use their existing operations.

Apply [migration 05240](../supabase/migrations/20261201005240_finding_dismissal_reason.sql)
and ensure the Data API has picked up the new signature before deploying the
updated web server. The migration disables the former signature. Until the
updated server is deployed, dismissal requests from the older server fail.
Pre-migration dismissals stay dismissed until a material version change.
Their historical audit entries have no reason, and a new choice can be
recorded when dismissing a reopened version.

This uses the existing Supabase configuration and adds no dependencies.
OpenCharter is licensed AGPL-3.0-or-later. Run `pnpm test:db` on disposable Supabase
to exercise the rollback fixtures. See [finding races](finding-races.md) for
separate transaction coverage. An explicit sealed-document flag, when introduced,
must be included in the evidence eligibility check.
[Migration 04810](../supabase/migrations/20261201004810_finding_access.sql)
