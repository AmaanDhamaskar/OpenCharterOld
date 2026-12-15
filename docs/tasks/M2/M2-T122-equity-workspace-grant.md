# M2-T122 Verify the current workspace and exact Equity grant in one query

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T122-equity-workspace-grant |
| Base | milestone/M2 |
| Depends on | T43, T88, T115 |
| Requirements | EQ-15, EQ-16, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Resolve the race in T110 by proving the default company and the user’s own exact grant in the same statement snapshot. Neither condition alone suffices.

## Scope

One new migration after T115, isolated rollback-only SQL tests and docs/equity-workspace-grant.md. No writes, new privileges on tables, changes to default selection, new data, worker credentials, UI or applied migration edits.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Expose an authenticated-only stable RPC taking the expected company, caller, membership UUID and full membership version. Enforce active verified non-anonymous Auth and exact caller identity with the strict T43 claims convention. Use the existing get_default_company_id rule and return only the caller’s exact grant fields required by T110, including canonical UTC version, role and scopes. Deny missing, foreign, stale, inactive or non-default grants without revealing other companies. Retain tenant scoping and RLS. T110 checks the operation-specific permission.
- [ ] Test an unchanged grant after adding a lower company, a higher company that preserves the selection, replacement, demotion, changed version, foreign caller, expired and active bans, anonymous and malformed claims and each role. Confirm no disclosure to other users or anonymous callers. Document the exact T110 request and response including time zone and error semantics.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T110 review 3 confirms that separate reads of the default workspace and current grant cannot establish both in one snapshot. Serialize with T116.

- in_progress — Sole migration executor assigned 03500 to check the default company and exact caller grant in one snapshot. T116 follows this migration.

- in_review — PR #197 at ab70441. Hosted run 49502871204 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49502871204 passed. The current default company and exact caller grant share one database snapshot. Verified all five roles, lower and higher company membership, active accounts and microsecond versions.

- done — PR #197 squash-merged at 1024dc6. The current default company and exact caller grant share one database snapshot. Verified all five roles, lower and higher company membership, active accounts and microsecond versions.
