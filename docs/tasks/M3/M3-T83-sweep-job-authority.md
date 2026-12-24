# M3-T83 Bind sweep jobs to the exact active enrollment

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T83-sweep-job-authority |
| Base | milestone/M3 |
| Depends on | T30, T68, T71, T77 |
| Requirements | AG-3, AG-6, AG-9, AG-10 |
| Security-sensitive | yes |

## Goal

Carry the authorized schedule version from run creation through job claim, invocation and settlement. A paused or replaced enrollment must stop existing work even when the administrator’s membership remains valid.

## Scope

Migration 04660, isolated rollback tests including any affected sweep fixture in existing job tests and docs/sweep-job-authority.md. No cron tick, event hooks, model work, web routes or changes to interactive and decision authority.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Provide a private atomic helper for T31 that locks a valid T71 enrollment, creates the matching tenant-bound scheduled run with an immutable schedule ID and version binding and enqueues its T30 job. Provide a reusable enrollment check for the exact stored run. Never infer an original enrollment from current grants or attach one to an older unbound run. Preserve legacy history.
- [ ] Require the binding for scheduled enqueue, claim, lease checks, invocation and settlement. Preserve the existing checks and the lock order in T71, including through T77. Stale jobs must not block polling of other work. Deny paused, changed or missing enrollments and invalid accounts or grants. Keep the existing interactive and action decision paths intact.
- [ ] Test both pairs, unbound and substituted runs, cross-company and version mismatches, pending and already leased work, pause, reschedule, re-enrollment, revocation, stale settlement, recovery, and successful invocation under a valid lease. Exercise all roles and operations under RLS for any new table. Adapt existing scheduled job fixtures to use the real enrollment without weakening any checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T30 checks the admin grant but predates schedule versions. Separate lease enforcement from T31 dispatch so pause and re-enrollment invalidate queued and running work.

- in_progress — Migration 04660 assigned. Bind both scheduled job kinds to T71 enrollment versions before dispatch. Verify paused and superseded work cannot use the T30 lease or T77 invocation.

- in_review — PR #300 at 003b08a. Hosted run 51539551073 passed. Independent review assigned. Migration 04660 adds immutable schedule bindings for dispatch through settlement. All checks passed after an image registry rate limit.

- in_review — APPROVE. Hosted run 51539551073 passed. Round 1 approved. Migration 04660 pins T71 schedule versions on sweep runs. Claims prefer eligible jobs. Pause and reschedule invalidate old jobs, leases and invocations.

- done — PR #300 squash-merged at 1bebec8. Round 1 approved. Migration 04660 pins T71 schedule versions on sweep runs. Claims prefer eligible jobs. Pause and reschedule invalidate old jobs, leases and invocations.
