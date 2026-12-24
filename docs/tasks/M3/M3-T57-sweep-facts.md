# M3-T57 Restrict sweep reads to current eligible evidence

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T57-sweep-facts |
| Base | milestone/M3 |
| Depends on | T31, T32, T56 |
| Requirements | AG-3, AG-4, ROLE-4 |
| Security-sensitive | yes |

## Goal

Give the two deterministic detectors narrow verified inputs while protecting privileged and out-of-scope records.

## Scope

Migration 05100, rollback tests and docs/sweep-facts.md. Expose only necessary sweep facts or existing secure references through worker-only operations. Preserve existing source access rules.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Validate company, exact grant, account, workspace, active enrollment and current lease against the requested run before access. Resolve the exact enrolled actor, grant, schedule version, task and any T72 event targets from the current job for T35 and T37. Bound and paginate reads with explicit completeness and revision checks. Keep noneligible, privileged and sealed records inaccessible, including through counts and errors. Never expose generic table reads or reusable access tokens.
- [ ] Test both detectors’ data needs, every role, unauthorized workspaces and tenants, inactive enrollment, changes during paging, stale lease, protected sources, malformed requests and missing facts. Verify RLS on any new storage. Use synthetic records.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T37 needs bounded service reads for sweeps with no user bearer.

- todo — T30 returns only a job claim. Verify and load the current enrolled scope before any detector inputs.

- in_progress — Executor assigned migration 05100. Bind paged facts to exact live sweep authority and eligible sources, including event targets.

- in_review — PR #326 at 201211b. Hosted run 51615991060 passed. Independent review assigned. Verify binding, sensitive source exclusion, pinned paging and review audits. T111 through T113 cover worker and multi-target integration.

- changes_requested — Round 1 on PR #326. Protect unrelated findings when an instrument cannot qualify for preview. Prove review reads stay within the exact batch.

- changes_requested — Fix 1 assigned at 201211b. Give T111 and T113 a redacted suppression signal aligned to T32. Add multi-target, protected-link and Vault audit tests. Document commit-only gateway checks.

- in_review — PR #326 at 8e4b5a0. Hosted run 51620028907 passed. Independent review assigned. Round 2 covers protected links, redacted suppression with valid consent filings and precise review denials for unselected instruments.

- in_review — APPROVE. Hosted run 51620028907 passed. Round 2 approved. Migration 05100 pins eligible facts and guards Vault reviews. Protected links allow unrelated consent filings. T111–T113 integrate both detectors.

- done — PR #326 squash-merged at 262e39c. Round 2 approved. Migration 05100 pins eligible facts and guards Vault reviews. Protected links allow unrelated consent filings. T111–T113 integrate both detectors.
