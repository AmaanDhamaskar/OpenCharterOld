# M3-T96 Stabilize the worker package typecheck test under CI load

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T96-worker-typecheck-timeout |
| Base | milestone/M3 |
| Depends on | T12 |
| Requirements | AG-6, AG-7 |
| Security-sensitive | yes |

## Goal

Keep the real TypeScript package and browser isolation checks reliable as the dependency graph grows.

## Scope

Only scripts/agent-package.test.ts and a short rationale in the test. No production code, package changes, global limits, suite configuration or workflow edits.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Keep every assertion and the full real TypeScript program check. Give only the installed Node export typecheck case an explicit, bounded time limit consistent with existing integration tests. Never retry or skip a failing assertion. Verify the exact test runs in the full suite and the package remains unavailable through browser resolution.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Hosted jobs 159358157323 and 159411128473 each timed out at scripts/agent-package.test.ts line 66 after 5000 ms. Both passed unchanged on retry.

- in_progress — Preserve the full browser isolation and real installed export checks. Adjust only the bounded timeout for the TypeScript program case.

- in_review — PR #315 at f698502. Hosted run 51583405484 passed. Independent review assigned. Verify the case-specific 15 second timeout and unchanged Node and browser resolution assertions.

- in_review — APPROVE. Hosted run 51583405484 passed. Round 1 approved. Only the installed Node export test gets 15 seconds. Browser and private export assertions unchanged.

- done — PR #315 squash-merged at 9913f1e. Round 1 approved. Only the installed Node export test gets 15 seconds. Browser and private export assertions unchanged.
