# M3-T109 Race sweep and interactive reservations against one monthly budget

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T109-sweep-metering-races |
| Base | milestone/M3 |
| Depends on | T56, T103 |
| Requirements | AG-3, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Demonstrate the shared company ceiling under real contention after T56 refactors both metering paths.

## Scope

Existing disposable PostgreSQL concurrency harness through 05000 or newer, synthetic fixtures, hosted verification and docs/sweep-metering.md. Preserve the original T10 upgrade case. No production changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use separate sessions synchronized on an observed database wait. Compete a live leased sweep reservation and an interactive reservation for the last allowance. Test both orders. Verify a single committed winner, exact monthly and run counters and no partial reservation for the loser. Include a rollback and an expired invocation after waiting.
- [ ] Use deterministic barriers, bounded waits and safe diagnostics. Keep prior harness cases mandatory and reuse the existing database setup where possible. Do not print record contents, tokens or credentials. Never reset, drop or truncate.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T56 tests mixed accounting in rollback fixtures. The concurrent T10 CI harness stops at 04250, before the shared metering routines.

- todo — Clarify docs/sweep-metering.md as requested in T56 review. Expiry is checked at the end of the RPC. Verify the committed receipt separately before provider dispatch.

- in_progress — Exercise shared budget contention through 05000 in both commit orders, including rollback and expiry. Keep all previous concurrency checks.

- in_review — PR #356 at 579e0d6. Hosted run 51706205171 passed. Independent review assigned. Review mixed reservations in both orders, rollback and expiry under contention.

- in_review — APPROVE. Hosted run 51706205171 passed. Round 1 approved. Both reservation orders, rollback and expiry passed. Rerun the fixture if it spans UTC month rollover.

- done — PR #356 squash-merged at 5af4d3e. Round 1 approved. Both reservation orders, rollback and expiry passed. Rerun the fixture if it spans UTC month rollover.
