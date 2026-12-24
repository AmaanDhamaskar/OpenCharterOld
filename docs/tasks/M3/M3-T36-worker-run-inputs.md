# M3-T36 Load authorized read tools and exact citations in the worker

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T36-worker-run-inputs |
| Base | milestone/M3 |
| Depends on | T17, T23, T24, T25, T63, T64, T65 |
| Requirements | AG-1, AG-2, AG-6, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Connect interactive skills to the actual scoped Equity, vault and Compliance record at one verified grant.

## Scope

apps/worker/src/agent/readers and docs/agent-readers.md. Use existing private readers where available. No direct unscoped service access, bypass of document audit or new read RPC without separate task.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Implement bounded read adapters with explicit company and exact grant checks before and after access. Keep source identity server-owned, require complete revisions, exclude privileged and sealed material and use audited vault access. Verify provenance and derived citations. Do not persist a user's bearer or silently substitute service privileges.
- [ ] Test representative trusted shapes and current integrations, cross-role scope, changed actor or revision, ambiguous source, pagination omission, cancellation, and content injection. Document any reads that require a fresh interactive session after restart.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Resolve evidence through approved application boundaries.

- todo — Also depends on M3-T63. T24 requires the authoritative workspace before the audited content read. Company-wide search on its own cannot provide that guarantee.

- todo — Also depends on M3-T64. Keep the audited content path separate from workspace selection and general reader integration.

- todo — Also depends on M3-T65. Give Compliance its own bounded reader before composing the Equity and vault tools.

- in_progress — Bind scoped Equity reads, T64 and T65 for interactive skills. Keep to worker readers without changing package exports. Use type-only contracts and exercise actual skills in tests. T75 owns the independent real Compliance gateway run.

- in_review — PR #290 at 1c91846. Hosted run 49720946987 passed. Independent review assigned. Round 1 verifies the grant-bound reads, exact citations and row-limit handling. The expanded tests include all three skills and fixtures.

- changes_requested — Round 1 on PR #290. Queued fix 1 for a missing final run check after Core’s Equity confirmation. Verify no citations are released if the run becomes terminal during the last head and membership reads.

- changes_requested — Fix 1 assigned at 1c91846. Require a final current run check after the last Equity head and membership confirmation under the same cancellation and deadline. Test a run ending during the final checks with no release.

- in_review — PR #290 at a45fa4f. Hosted run 49724389391 passed. Independent review assigned. Round 2 verifies a last run check following Core’s Equity confirmation.

- in_review — PR #290 at a45fa4f. Fresh reviewer assigned to resume round 2 after session interruption. CI passed, no verdict recovered.

- in_review — APPROVE. Hosted run 49724389391 passed. Round 2 approved. All three interactive readers are run-bound. Equity checks the active run after final membership and ledger confirmation. T75 owns the Compliance gateway walkthrough.

- done — PR #290 squash-merged at df5431e. Round 2 approved. All three interactive readers are run-bound. Equity checks the active run after final membership and ledger confirmation. T75 owns the Compliance gateway walkthrough.
