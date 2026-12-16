# M3-T10 Reserve and reconcile model costs atomically

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T10-agent-budget |
| Base | milestone/M3 |
| Depends on | T07, T09 |
| Requirements | AG-7, AG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Prevent concurrent runs or retries from spending the same company budget.

## Scope

Migration 04200, rollback database tests, a concurrency test with registration, and docs/agent-budget.md. No external calls or editable client balances.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Implement worker-only atomic reservation and settlement with explicit company, run, call and exact limits. Enforce current authority, per-run token and cost limits and company UTC-month ceiling under locks. Persist run counters, per-call state and conservative outstanding usage. Reconcile exactly once, including retries across month boundaries. Uncertain calls remain charged at their reserved maximum. Reject conflicting replays and terminal or inactive runs.
- [ ] Enable RLS on every new table and test all operations for every role. Prove two competing reservations cannot both consume the last balance, cross-tenant and user denial, rollback, stale and duplicate settlement and safe handling of over-limit reports. Keep billing metadata free of prompts and credentials.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Make metering durable across workers, failures and replays.

- in_progress — Migration 04200 assigned exclusively. Enforce shared monthly and run ceilings, exact retries and conservative settlement. Verify concurrently in isolated Postgres. T56 later extends authority to sweep jobs.

- in_review — PR #262 at 303a137. Hosted run 49681296119 passed. Independent review assigned. Verify worker-only accounting and positive reservations, rollover, conservative charges and the last-balance race.

- changes_requested — Round 1 on PR #262. A cost overrun can leave the rest of the tenant monthly allowance available to a different run.

- changes_requested — Fix 1 assigned at 303a137. Block new reservations under the shared lock in the original company-month for a verified overrun. Also cover invalid reports that can conceal overruns. Preserve recovery and settlement for earlier calls. Test two runs with nominal balance left, rollover and another tenant.

- in_review — PR #262 at 88ea5e9. Hosted run 49684426999 passed. Independent review assigned. Round 2 verifies company-month halts for overrun and invalid usage, independent recovery, rollover and isolation.

- in_review — APPROVE. Hosted run 49684426999 passed. Round 2 approved. Invalid usage and overruns halt new reservations in the original company UTC month. Recovery, prior settlement and other tenants remain available.

- done — PR #262 squash-merged at 9fce0a8. Round 2 approved. Invalid usage and overruns halt new reservations in the original company UTC month. Recovery, prior settlement and other tenants remain available.
