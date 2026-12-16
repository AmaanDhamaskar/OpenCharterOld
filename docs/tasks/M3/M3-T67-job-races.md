# M3-T67 Prove lease fencing and job recovery across connections

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T67-job-races |
| Base | milestone/M3 |
| Depends on | T16, T30 |
| Requirements | AG-3, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Demonstrate durable deduplication and exclusive claims with two real database connections.

## Scope

Only disposable database scripts, synthetic fixtures, the existing hosted verification job and docs/agent-job-races.md. No migrations or production changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T16’s isolated database harness with real migrations. Synchronize competing enqueues and claims for the same authorized job. Prove exactly one current lease, correct retry after simulated crash and lease expiry, refusal of a stale completion, and no second terminal transition or duplicate job. Include cross-company and revocation checks under contention.
- [ ] Exercise the scenarios with deterministic barriers and hard timeouts in CI. Avoid remote connections, secret or payload output and destructive database operations. Preserve all existing checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Move the concurrent queue checks out of T30 so its migration and rollback tests can proceed in parallel with T16. Keep CI edits serialized.

- in_progress — Use T16’s isolated harness up through migration 04600. Own the CI concurrency step. List GNU timeout in docs/agent-races.md and the new guide. T68 owns the subsequent migration and related rollback tests.

- in_review — PR #289 at c7900c9. Hosted run 49719091024 passed. Independent review assigned. Round 1 checks queue contention, recovery, revocation and isolated fixture RLS.

- in_review — APPROVE. Hosted run 49719091024 passed. Round 1 approved. Concurrent claims and crash recovery preserved one live lease and a single terminal result. The fourth race suite is part of hosted verification.

- done — PR #289 squash-merged at bf3c071. Round 1 approved. Concurrent claims and crash recovery preserved one live lease and a single terminal result. The fourth race suite is part of hosted verification.
