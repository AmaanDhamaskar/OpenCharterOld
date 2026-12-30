# M4-T226 Make worker startup checks reliable under CI load

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T226-worker-startup-test |
| Base | milestone/M4 |
| Depends on | T80, T151 |
| Requirements | ADM-3, REC-5, AG-3 |
| Security-sensitive | yes |

## Goal

Keep the real worker startup assertions reliable while the full M4 suite runs on shared CI runners.

## Scope

Test-only adjustments in apps/worker/src/index.test.ts and directly related test documentation. No production code, runtime deadlines, retries, CI changes, additional dependencies or credentials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Investigate the five-second private worker polling test timeout on run 52745220245, job 163260513812 and the worker startup failure on the first attempt of run 52762917769. Report only safe test names and timing information. Preserve real child process startup and isolated loopback assertions.
- [ ] Use observable readiness or settlement for each positive wait and an explicit finite test deadline that accounts for startup, assertions and shutdown. Keep negative controls meaningful. Avoid broad timeout changes, skipping tests, retries and additional fixed sleeps. Always terminate children and listeners after failure or cancellation.
- [ ] Run the worker entry point suite in the normal full test job and verify the existing disabled, failed and concurrent startup cases. Document the cause and chosen test-only bounds.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T151 and T216 needed unrelated worker startup retries. Preserve the production timing checks.

- in_progress — Give the real worker startup checks bounded time for readiness and shutdown without changing production behavior.

- in_review — PR #619 at 67671b9. Hosted run 52772369928 passed. Independent review assigned. Check observable readiness, negative controls and cleanup deadlines on the real worker suite.

- in_review — APPROVE. Round 1 on PR #619. Round 1 approved. All 22 real worker startup tests passed using bounded waits for observed events.

- done — PR #619 squash-merged at 5783531. Round 1 approved. All 22 real worker startup tests passed using bounded waits for observed events.
