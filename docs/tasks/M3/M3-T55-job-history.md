# M3-T55 Authorize encrypted history for leased jobs

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T55-job-history |
| Base | milestone/M3 |
| Depends on | T08, T30, T31, T32, T59, T68, T77, T83, T89, T100 |
| Requirements | AG-3, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Allow the worker to restore and journal a sweep or a decided action after restart without a stored user session.

## Scope

Migration 04900, rollback tests and docs/agent-job-history.md. Use existing job, schedule, decision and encrypted history records. No new user-facing grants or effect execution.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Expose narrow worker operations with company, run, job and current lease fencing. Authorize only the exact enrolled sweep with active grant and account, or the matching recorded decision and restricted approval continuation. Keep interactive session requirements intact. A job must never confer a general user read capability.
- [ ] Reuse T08 envelope, retention, sequence, paging, binding and retry invariants. Verify permissions for each role, cross-company attempts, forged or expired leases, pause, changed grants, wrong task, decision substitution, terminal runs and duplicate appends. Cover every operation with RLS tests for any new storage.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Interactive history requires a live user session. Background work needs independently checked lease authority.

- todo — Also depends on M3-T59. The T08 encrypted event reader cannot establish the last expected sequence after process loss. T17 requires independently verified descriptors for omission checks.

- todo — Also depends on M3-T68. The user session may end before the worker resumes. A committed decision must be recoverable independently of the browser. Keep the effect behind the exact T15 approval.

- todo — Also depends on M3-T77. T30 fences individual jobs. Interactive requests and multiple decisions can reference the same run. T27 needs a shared database owner check that also works across worker processes.

- todo — Also depends on M3-T83. Use T83 for exact active enrollment checks under the lease. Never infer an enrollment from a current grant.

- todo — Also depends on M3-T89. Serialize 04810 before job history.

- todo — Also depends on M3-T100. Serialize 04820 before 04900.

- in_progress — Migration 04900. Bind T08 and T59 event operations to exact leased sweeps and action continuations. Preserve interactive isolation, role denials and T77 fencing. T98 supplies the worker journal.

- in_review — PR #321 at 2b24fc2. Hosted run 51598115474 passed. Independent review assigned. Check job lease and invocation fencing, after-session decisions, sweep authority, exact sequence and T08 and T59 compatibility. T103 covers separate-transaction regressions.

- in_review — APPROVE. Hosted run 51598115474 passed. Round 1 approved. Migration 04900 binds the journal to active leases and invocation ownership. Both edit delivery orders tested. T103 verifies races.

- done — PR #321 squash-merged at b3d28af. Round 1 approved. Migration 04900 binds the journal to active leases and invocation ownership. Both edit delivery orders tested. T103 verifies races.
