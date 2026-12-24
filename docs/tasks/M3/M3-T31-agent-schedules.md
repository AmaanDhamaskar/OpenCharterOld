# M3-T31 Schedule and target the first two workspace sweeps

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T31-agent-schedules |
| Base | milestone/M3 |
| Depends on | T30, T68, T71, T83, T85 |
| Requirements | AG-3, AG-6, AG-9, AG-10 |
| Security-sensitive | yes |

## Goal

Dispatch due record-integrity and Compliance sweeps from a current T71 enrollment.

## Scope

Migration 04700, rollback tests and docs/sweep-schedules.md. Use supported pg_cron scheduling and T30 job contracts. No external calls or finding implementation.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Implement bounded UTC tick dispatch using the authorized T71 schedule and T30 queue. Bind each run to an exact enrollment, verified active grant and scoped workspace. Support missed ticks and idempotent dispatch, with a shared private enqueue path suitable for T72. Never expose global service data to users.
- [ ] Exercise real dispatch, cross-company isolation, duplicate ticks, pause, invalid authorization, failed enqueue and retries in disposable database tests. Test RLS by role and operation for new storage. Document pg_cron availability, degraded behavior and activation. T72 owns record triggers and T73 owns synchronized race tests.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Make both scheduled and relevant-event detection durable.

- todo — Also depends on M3-T68. The user session may end before the worker resumes. A committed decision must be recoverable independently of the browser. Keep the effect behind the exact T15 approval.

- todo — Also depends on M3-T71. Separate schedule control and RLS from dispatch so the authority model receives its own review.

- todo — Also depends on M3-T83. Use the T83 private producer for every scheduled run. T31 owns bounded selection, idempotence, due times and tick registration. Preserve T71 lock order and handle invalid candidates without starving other tenants.

- todo — Also depends on M3-T85. Serialize migration 04670 before the first scheduled tick migration.

- in_progress — Migration 04700 assigned. Use T83 for both dispatch paths and T71 for eligibility. Prove bounded and idempotent UTC ticks, missed ticks and rollback. Keep relevant record events in T72.

- in_review — PR #305 at cea2add. Hosted run 51553748252 passed. Independent review assigned. Migration 04700 dispatches up to 32 schedules per tick via the T83 producer. T72 handles relevant events and T73 covers races.

- in_review — APPROVE. Hosted run 51553748252 passed. Round 1 approved. Migration 04700 handles up to 32 eligible schedules per minute, coalesces missed ticks and retries failed enqueue after five minutes. Verify pg_cron activation on deployment.

- done — PR #305 squash-merged at f3bf6f3. Round 1 approved. Migration 04700 handles up to 32 eligible schedules per minute, coalesces missed ticks and retries failed enqueue after five minutes. Verify pg_cron activation on deployment.
