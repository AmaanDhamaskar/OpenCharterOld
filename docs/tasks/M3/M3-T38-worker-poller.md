# M3-T38 Consume fenced jobs and resume approved work

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T38-worker-poller |
| Base | milestone/M3 |
| Depends on | T29, T30, T35, T37, T55, T58, T67, T78, T84, T92, T108, T117 |
| Requirements | AG-1, AG-3, AG-4, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Run a private, explicitly configured agent worker alongside existing extraction services.

## Scope

apps/worker/src/agent/poller, private worker adapters for tracking callback completion through T58, T37 and T92, worker startup integration, tests and docs/agent-polling.md. No UI, network listener or changes to other worker permissions.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Use a fixed configured company, bounded concurrency, leases, cancellation, retry limits and safe shutdown. Dispatch the verified job kind to the matching graph, recheck access at every sensitive boundary and use the exact receipt to finish. No persisted user sessions. Refuse unavailable user-only reads. Handle interrupted approval and resume without replaying effects.
- [ ] Exercise disabled startup, bad config, competing pollers, stale lease, crash and recovery, attempts exhausted, account or enrollment changes, typed failures and graceful shutdown. Verify existing worker startup and extraction restart coverage remains green.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Enable background execution only by explicit configuration.

- todo — Also depends on M3-T55. Interactive history requires a live user session. Background work needs independently checked lease authority.

- todo — Also depends on M3-T58. Reuse interactive safety checks and avoid saving user sessions for background jobs.

- todo — Also depends on M3-T67. Move the concurrent queue checks out of T30 so its migration and rollback tests can proceed in parallel with T16. Keep CI edits serialized.

- todo — Also depends on M3-T78. T27 defines and tests the exclusive invocation contract around the graph. T78 binds it to T77 before any worker route or poller can invoke a graph.

- todo — Also depends on M3-T84. Use the T78 guard with the exact claim shape verified by T84.

- todo — Also depends on M3-T92. Use T92 for the background decision path.

- todo — Also depends on M3-T108. Distinguish an intermediate job completed with release from a retryable release. Do not settle any job twice.

- todo — Also depends on M3-T117. Require the exact claim verification through T58 before dispatch.

- in_progress — Connect T37 and T92 to explicit opt-in polling. Supply the Compliance clock, time zone and lead interval. Verify exact claims and avoid duplicate settlement or effects on recovery.

- in_review — PR #350 at da76e3d. Hosted run 51694390407 passed. Independent review assigned. Round 1 checks opt-in startup alongside extraction, one active job per process, current lease verification and recovery after unconfirmed settlement.

- changes_requested — Round 1 on PR #350. Cleanup can outlast the cancelled result. Wall-clock skew can exhaust valid claims. Fractional attempt fields can round to valid integers.

- changes_requested — Fix 1 assigned at da76e3d. Track cleanup through the production adapters while preserving prompt caller cancellation. Use monotonic time with database authority. Verify exact integer attempts on both RPCs.

- in_review — PR #350 at 323f525. Hosted run 51698057424 passed. Independent review assigned. Round 2 checks callback cleanup, skew and exact integer decoding for claim and settlement.

- in_review — APPROVE. Hosted run 51698057424 passed. Round 2 approved. Verified claim and settlement integers, skew tolerance and callback cleanup for the one-job private poller.

- done — PR #350 squash-merged at c1764b3. Round 2 approved. Verified claim and settlement integers, skew tolerance and callback cleanup for the one-job private poller.
