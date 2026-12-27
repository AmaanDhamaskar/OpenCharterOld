# M4-T45 Verify guest limits under simultaneous issuance and verification

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T45-guest-limit-concurrency |
| Base | milestone/M4 |
| Depends on | T42, T37 |
| Requirements | SIG-2, SIG-5, SIG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Show that a waiting request cannot overspend the same assignment budget in parallel or lose the previous committed counter.

## Scope

Only scripts/db/, the workspace job in .github/workflows/verify.yml and docs/signing-guest-storage.md. Follow T33 and the existing disposable pinned no-network PostgreSQL harness. No migration, deployment access, application endpoint or changes to existing checks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Exercise competing real transactions near each T42 limit. Observe the lock dependency explicitly and prove that the waiter rechecks committed state. Verify commit, rollback, simultaneous replacement contexts and another tenant with the same assignment ID. Bound all waits and verify the exact stored result.
- [ ] Confine all fixtures and cleanup to the disposable job-owned database and directory. No reset, drop or truncate commands. Keep CI permissions read-only, output fixed and failure handling bounded. Exercise teardown on failure and success.
- [ ] Run the new hosted checks with all previous gates intact. Document observed timing and remaining service integration tests.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Serialize workflow edits after T37. Keep fixtures private to the race harness.

- in_progress — Exercise issuance and verification contention on real connections with held locks and rollbacks in the disposable CI database.

- in_review — PR #440 at 1c28e5a. Hosted run 52045851433 passed. Independent review assigned. Review observed assignment contention, transaction outcomes, tenant independence, cooldown and rolling window isolation and teardown.

- in_review — APPROVE. Hosted run 52045851433 passed. Round 1 approved. Both rolling budgets, cooldown, rollback, tenant isolation and forced teardown passed under contention.

- done — PR #440 squash-merged at 340cf3f. Round 1 approved. Both rolling budgets, cooldown, rollback, tenant isolation and forced teardown passed under contention.
