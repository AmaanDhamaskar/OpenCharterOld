# M3-T30 Lease tenant-scoped agent jobs durably

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T30-agent-queue |
| Base | milestone/M3 |
| Depends on | T07, T15 |
| Requirements | AG-1, AG-3, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Support durable, fenced work claims for interactive runs, approved resumptions and scheduled sweep jobs.

## Scope

Migration 04600, rollback role and lease tests, docs/decisions/0021-agent-queue.md. No scheduler triggers, worker process or generic action payloads.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Evaluate pgmq against the mandatory company_id, RLS and role coverage rules. If generated tables cannot satisfy them, use a private PostgreSQL job table with explicit tenant isolation and record the decision as in M1. Require a real run and authorized job kind and support deduplicated enqueue, expiring lease, fenced completion, retry with bounded backoff and terminal handling. Keep credentials and content out of jobs.
- [ ] Prevent direct unauthorized claims, cross-company access, old lease completion, duplicate effects and work after revocation. Enforce current grants at access and use fixed errors. Test every role and operation with RLS, two claimants and recovery after crash.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Prefer pgmq where it meets the mandatory tenant policy.

- todo — Keep this task to migration 04600, rollback tests and the decision record. Exercise the two claimants and expired lease recovery sequentially in SQL here. T67 owns synchronized concurrency checks and CI registration. T68 owns the decision queue producer and approval continuation, including the effect check. Provide its narrow internal enqueue and locked lease validation interfaces. Do not grant the worker arbitrary authority to manufacture a job. T31 will supply the sweep producer and enrollment checks.

- in_progress — Exclusive migration 04600. Provide tenant-scoped claimed jobs, locked validation and terminal records. Keep two-claimant simulations in SQL. T67 owns concurrent CI and T68 owns approval enqueue and fenced execution.

- in_review — PR #283 at f4062d1. Hosted run 49709147840 passed. Independent review assigned. Verify queue leasing, role-based RLS, deadlock and expiry handling, claim recovery and exact decision binding. T67 supplies concurrent CI.

- changes_requested — Round 1 on PR #283. Fix 1 queued for expired fourth lease and revocation of the distinct approver after claim. Align the queue description with decision 0021.

- changes_requested — Fix 1 assigned at f4062d1. Add rollback regressions for unacknowledged fourth expiry and loss of the distinct reviewer's grant. Link decision 0021 in both related docs/ARCHITECTURE.md passages.

- in_review — PR #283 at aa2b6a5. Hosted run 49712916532 passed. Independent review assigned. Round 2 covers the full queue, fourth lease expiry without settlement, loss of reviewer authority and architecture decision 0021.

- in_review — APPROVE. Hosted run 49712916532 passed. Round 2 approved. Migration 04600 binds tenant, run and current grants to expiring leases. T67 tests concurrent claims. T68 fences effects. T71 handles enrollment before T31.

- done — PR #283 squash-merged at f965da0. Round 2 approved. Migration 04600 binds tenant, run and current grants to expiring leases. T67 tests concurrent claims. T68 fences effects. T71 handles enrollment before T31.
