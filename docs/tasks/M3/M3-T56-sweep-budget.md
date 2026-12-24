# M3-T56 Meter optional sweep explanations under a live lease

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T56-sweep-budget |
| Base | milestone/M3 |
| Depends on | T10, T31, T55, T101 |
| Requirements | AG-3, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Apply the same atomic run and monthly limits to agent explanations for scheduled and event sweeps.

## Scope

Migration 05000, database tests and docs/sweep-metering.md. Reuse the existing accounting tables, worker entry points where appropriate and exact arithmetic. No client grants or model calls.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Only an authorized worker with the exact active sweep job, tenant, grant and enrollment can initiate a call. Serialize against the same company budget as T10. Preserve at-most-once charging, authoritative reconciliation and conservative accounting on crash, expiry and ambiguous responses. No stored user token or caller-selected authority.
- [ ] Cover every role, tenant and binding mismatch, stale lease, changed enrollment, duplicate attempts, competing sweep and interactive calls, month rollover and over-budget failures. Test RLS for any new storage.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Explanation calls by scheduled workers must share T10 accounting without an interactive session.

- todo — Also depends on M3-T101. Serialize 04910 before 05000.

- in_progress — Executor assigned migration 05000. Share exact T10 ceilings across interactive and scheduled calls and preserve conservative accounting.

- in_review — PR #325 at 5b8c992. Hosted run 51609831146 passed. Independent review assigned. Verify exact shared T10 ceilings, crash recovery and the original owner requirement. T109 covers synchronized database races.

- in_review — APPROVE. Hosted run 51609831146 passed. Round 1 approved. Migration 05000 shares T10 company limits. Only the original owner can reconcile a new outcome. T109 covers contention and clarifies expiry timing.

- done — PR #325 squash-merged at e6d7554. Round 1 approved. Migration 05000 shares T10 company limits. Only the original owner can reconcile a new outcome. T109 covers contention and clarifies expiry timing.
