# M3-T31 Schedule and target the first two workspace sweeps

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | todo |
| Branch | task/M3-T31-agent-schedules |
| Base | milestone/M3 |
| Depends on | T30, T68 |
| Requirements | AG-3, AG-6, AG-9, AG-10 |
| Security-sensitive | yes |

## Goal

Schedule record integrity and Compliance sweeps and coalesce relevant record changes into bounded work.

## Scope

Migration 04700, database and race tests and docs/sweep-schedules.md. Use supported pg_cron scheduling and T30 job contracts. No external calls or finding implementation.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Create RLS-tested company-scoped sweep_schedules with admin-only explicit enrollment, valid workspace and current authority. Support pause, cadence and bounded UTC dispatch. Hook relevant Equity postings, evidence and obligation changes transactionally. Handle duplicate events, missed ticks and scheduled versus event overlap. Keep targets scoped and content-free. No global service data reads exposed to users.
- [ ] Test every role and operation, concurrent scheduling, no activation before enrollment, privilege exclusion, disabled or revoked scope and cross-tenant event isolation. Exercise actual scheduling function in disposable database and document extension availability, degraded behavior and activation.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Make both scheduled and relevant-event detection durable.

- todo — Also depends on M3-T68. The user session may end before the worker resumes. A committed decision must be recoverable independently of the browser. Keep the effect behind the exact T15 approval.
