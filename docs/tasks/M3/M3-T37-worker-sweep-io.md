# M3-T37 Bind scheduled work to authorized facts and finding receipts

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T37-worker-sweep-io |
| Base | milestone/M3 |
| Depends on | T32, T33, T34, T36, T56, T57, T58, T95, T111, T113 |
| Requirements | AG-3, AG-4, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Connect scheduled runs to read-only nonprivileged detection inputs and idempotent finding storage.

## Scope

T32 operations and T35 integration in apps/worker/src/agent/sweeps using T112 and T113, tests and docs/sweep-worker.md. No database permission expansion or web routes.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Use the enrolled company, sweep, grant and event from the verified job. Load only eligible complete source sets, recheck live enrollment, apply bounded scans and fail closed on partial data. Use narrow worker RPCs for filing and deduplication with verified commit receipts. Keep unreadable evidence, secrets and privileged records outside explanations, findings and logs.
- [ ] Test both sweeps end to end with realistic adapters, stale leases, malformed or mixed tenants, disabled schedule, rolled-back responses, loss of authority mid-run, duplicate work and unsupported source limits. Document retry and partial scan behavior.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Wire trusted scheduled reads independently of the web session.

- todo — Also depends on M3-T56. Explanation calls by scheduled workers must share T10 accounting without an interactive session.

- todo — Also depends on M3-T57. T37 needs bounded service reads for sweeps with no user bearer.

- todo — Also depends on M3-T58. Reuse interactive safety checks and avoid saving user sessions for background jobs.

- todo — Also depends on M3-T95. Require T95 and fresh audited inputs before T32. Never trust caller-provided citation arrays.

- todo — Also depends on M3-T111. Use T111 explicit transaction selection from the T57 snapshot. Never widen an empty batch to a full scan.

- todo — Also depends on M3-T113. Use T112 verified authority and T113 readCurrent. Retain T32 operations and integrated graph tests.

- todo — T37 owns verified preview, filing and receipts, integrated with both production detectors and job adapters.

- in_progress — Compose T113 with both T35 sweep graphs and T58. Verify T32 preview and durable filing with current authority before T38 starts polling.

- in_review — PR #348 at 4f87241. Hosted run 51688603059 passed. Independent review assigned. Round 1 checks T32 receipts, authorization and rollback handling across both sweep graphs.

- in_review — APPROVE. Hosted run 51688603059 passed. Round 1 approved. Both production sweep paths verify current authority, complete source sets and independently committed filing receipts.

- done — PR #348 squash-merged at 7988d12. Round 1 approved. Both production sweep paths verify current authority, complete source sets and independently committed filing receipts.
