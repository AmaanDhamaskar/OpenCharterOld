# M3-T58 Connect encrypted history and spend controls to fenced jobs

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T58-job-adapters |
| Base | milestone/M3 |
| Depends on | T17, T18, T27, T35, T55, T56, T98, T99, T112 |
| Requirements | AG-3, AG-5, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Support background graph checkpoints, audit and sweep metering using the job-specific authority path.

## Scope

Private worker checkpoint invocation and job adapters using T98 storage and T99 metering with tests and docs/agent-job-adapters.md. No polling loop, worker startup, web changes or new grants.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Validate job bindings from the exact committed lease receipt. Use T55 and T56 contracts, preserve T17 and T18 protections and isolate user-session paths. Never substitute a sweep job for interactive authority or use approval continuation for model I/O. Enforce hard timeouts and cancellation.
- [ ] Exercise a mock sweep from encrypted checkpoint through a metered explanation and a separate restricted decision resume. Cover cancellation, crash recovery, stale grants and lease, forged receipts, cross-tenant data, rollback and ambiguous outcomes. Prove no second provider attempt on duplicate reservation.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Reuse interactive safety checks and avoid saving user sessions for background jobs.

- todo — Also depends on M3-T98. Use the leased journal and checkpoint storage for both job kinds.

- todo — Also depends on M3-T99. Use the verified sweep budget guard for explanations only.

- todo — T58 owns verified job orchestration and integration tests. Keep exact T78 ownership across graph recovery, decision checks and settlement.

- todo — Provide T35 outputJournal from T98. Preserve the full journal sequence across checkpoint and output events, verify the complete ordered recovery prefix and enforce the T35 bounds. Test a reclaimed attempt with a lost output response.

- todo — T99 consumes a trusted T57 binding. Use only the binding from T112 under the same verified ownership, never graph or caller fields. Exercise mismatches on the first bind as well as later attempts. T108 handles decision lineage and settlement separately.

- in_progress — Connect T98 storage, T99 sweep accounting and T112 facts under the same T78 owner. Use T108 for decisions and leave final graph verification to T92.

- in_review — PR #340 at 64bc88c. Hosted run 51666384466 passed. Independent review assigned. Round 1 checks encrypted recovery, metering, authority and restricted decision handoff under T78.

- changes_requested — Round 1 on PR #340. Fix 1 queued. Check the decision attempt and exact lease expiry for both job kinds before dispatch and bound stalled callbacks without early release.

- changes_requested — Fix 1 waits for M3-T117. T77 does not return a job attempt and caps the returned expiry. Use T117 before dispatch, then bound stalled callbacks without releasing an active owner.

- changes_requested — Fix 1 assigned at 5001235. T117 merged and integrated. Require its exact claim check before either dispatch and bound the caller wait on cancellation or owner expiry while preserving fenced cleanup. Test both callback paths.

- in_review — PR #340 at 6f86ba1. Hosted run 51674726443 passed. Independent review assigned. Round 2 checks T117 before acquisition, altered attempts and expiry, and bounded caller waits during stalled callbacks.

- in_review — APPROVE. Hosted run 51674726443 passed. Round 2 approved. Both adapters verify the full claim and bound stalled callbacks. Verified encrypted recovery, one provider attempt and restricted decision resume.

- done — PR #340 squash-merged at 8930a79. Round 2 approved. Both adapters verify the full claim and bound stalled callbacks. Verified encrypted recovery, one provider attempt and restricted decision resume.
