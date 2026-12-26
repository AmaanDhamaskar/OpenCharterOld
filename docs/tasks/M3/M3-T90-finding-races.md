# M3-T90 Race new findings against duplicate reports and human dismissals

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T90-finding-races |
| Base | milestone/M3 |
| Depends on | T73, T89 |
| Requirements | AG-3, AG-4, AG-9, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Prove that concurrent filing and dismissal preserve the exact current source facts and authorized reviewer intent.

## Scope

Existing isolated PostgreSQL concurrency harness and hosted verification registration, synthetic fixtures and docs/finding-races.md. No production changes or new migrations.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Synchronize real transactions on the migrated database. Race identical filings and a dismissal against an unchanged rerun and a changed fact. Verify both commit orders, no duplicate active finding, stale backfill rejection, exact dismissal and retained history. Recheck authority and source withdrawal after waits.
- [ ] Use deterministic barriers, bounded waits, synthetic fixtures and safe diagnostics. Keep existing suites mandatory. Do not print credentials or record contents or perform destructive database operations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Split concurrent checks from rollback tests. Serialize CI registration after T73.

- in_progress — Race T32 filings against duplicate work and T89 dismissal with deterministic database barriers. Keep existing hosted checks mandatory.

- in_review — PR #349 at ae76e22. Hosted run 51695485579 passed. Independent review assigned. Round 1 checks observed lock waits, both commit orders, exact receipts, authority changes and retained dismissal history.

- changes_requested — Round 1 on PR #349. Fixture table lacks direct RLS mutation tests.

- changes_requested — Fix 1 assigned at ae76e22. Probe all four RLS operations on the disposable fixture in a rollback transaction, preserving effective privilege checks and token isolation.

- in_review — PR #349 at 9811249. Hosted run 51698943380 passed. Independent review assigned. Round 2 checks direct mutation-policy probes alongside existing role ACL checks.

- in_review — APPROVE. Hosted run 51698943380 passed. Round 2 approved. Observed live PostgreSQL waits, both commit orders for dismissals, stale facts and complete fixture RLS checks.

- done — PR #349 squash-merged at fad9bd2. Round 2 approved. Observed live PostgreSQL waits, both commit orders for dismissals, stale facts and complete fixture RLS checks.
