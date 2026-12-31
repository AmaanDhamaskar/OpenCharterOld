# M4-T247 Keep the expanded invitation and guest database suite within its CI budget

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T247-signing-ci-time-budget |
| Base | milestone/M4 |
| Depends on | T80, T129, T177, T199, T213, T221, T224 |
| Requirements | SIG-2, SIG-3, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Keep the full isolated signing workflow reliable as the same job now checks invitation claims through post-verification notices.

## Scope

Test infrastructure only. Limit changes to the invitation-claims step in .github/workflows/verify.yml, its direct CI checks as needed and relevant verification documentation. No application, SQL, fixture behavior, job permissions, runtime or protocol deadline changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Check earlier workspace attempts for runs 52860937376 and 52863937651 and the work now included in --signing-invitation-claims. Record only safe timings and step conclusions. Distinguish the outer CI step timeout from the individual expiry checks. If historical duration data is unavailable, document that and use fresh safe timing evidence from CI.
- [ ] Set a finite step budget with margin for the complete suite under CI load. Keep the overall workspace limit, isolated network-free disposable PostgreSQL, all concurrency checks, clock controls, assertions, hard per-operation bounds and failure handling intact. No retries, skips or shortened coverage. Keep all existing job names and triggers.
- [ ] Verify the exact step and the rest of the workflow on the task head. Check any workflow contract tests and document the resulting bound. If the failure concerns an individual test instead of the overall step, identify it before making changes.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The invitation step timed out on T225 and T238 before passing on identical-head reruns.

- in_progress — Measure the expanded invitation suite and bound its CI step while retaining all test and runtime deadlines. Include T225's independent rerun failure.

- in_review — PR #635 at 978accc. Hosted run 52870016798 passed. Independent review assigned. Check the measured invitation step cap and unchanged inner deadlines. The new run passed in 170 seconds for the invitation suite.

- in_review — APPROVE. Round 1 on PR #635. Round 1 approved. Expanded invitation suite passed in 179 seconds under a six-minute step cap. Application and test deadlines are unchanged.

- done — PR #635 squash-merged at a796037. Round 1 approved. Expanded invitation suite passed in 179 seconds under a six-minute step cap. Application and test deadlines are unchanged.
