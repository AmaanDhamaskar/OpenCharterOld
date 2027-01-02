# M4-T290 Budget the hosted signing journey for committed publication tests

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T290-signing-completion-ci |
| Base | milestone/M4 |
| Depends on | T247, T253, T254, T259, T260 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Give the full invitation and signing database journey time to exercise real committed director publication in hosted verification. T262 review job 165030674378 reached the outer nine-minute step limit after 552 seconds. Preserve all test and release requirements.

## Scope

Only .github/workflows/verify.yml, the existing workflow assertions in scripts/ and docs/signing.md. Coordinate with the active T262 task on milestone/M4. No test implementation, fixture, database, feature, permissions, image or dependency changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the hosted step timings in runs 53284945250 and 53175854462 and the existing inner deadlines to set a finite invitation step budget with margin for the full publication journey. Keep the workspace job bounded at 35 minutes and the other deadlines unchanged. Preserve all existing tests, isolation, diagnostics, cleanup, commands and concurrency. No rerun loop or conditional bypass.
- [ ] Test the exact workflow budget with the existing assertion and a rejected change. Correct the current six-minute wording and record the supporting measured runs separately from any projection. Report the actual new verification timings and whether the run includes T262.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T262 review run 53284945250 reached the outer deadline. Keep each internal timeout and check in force.

- in_progress — Restore reliable CI for T262 and the standard publication journey. Keep the 35-minute workspace cap and every inner deadline.

- in_review — PR #686 at 8ff62ff. Hosted run 53291846055 passed. Independent review assigned. Verify the 14-minute step budget and unchanged test commands and internal deadlines. The T262 journey will run on PR #683 after integration.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #686. The closure proposal Playwright assertion and director replay setup failed on different reruns below the new step cap.

- changes_requested — Fix 1 assigned at 8ff62ff. Document both failure sites and measured budgets, retain every deadline, and reverify on the new head. Coordinate director replay timing with T262.

- in_review — PR #686 at b9cea22. Hosted run 53299209684 passed. Independent review assigned. Rerun the complete suite. The prior two failures are documented separately in the hosted verification notes.

- in_review — APPROVE. Round 2 on PR #686. Round 2 approved. The independent run took 460 seconds for the invitation suite and 1,687 seconds overall. Recheck both budgets with T262 and keep the replay authority within the original bundle.

- done — PR #686 squash-merged at 70995ab. Round 2 approved. The independent run took 460 seconds for the invitation suite and 1,687 seconds overall. Recheck both budgets with T262 and keep the replay authority within the original bundle.
