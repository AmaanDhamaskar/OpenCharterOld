# M3-T98 Bind encrypted history and checkpoint storage to a verified job

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T98-leased-journal |
| Base | milestone/M3 |
| Depends on | T17, T55, T60, T74, T78, T102 |
| Requirements | AG-3, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Restore an exact sweep or action continuation from encrypted history without a stored user bearer.

## Scope

Private apps/worker/src/agent job journal and checkpoint storage, existing internal journal helpers where necessary, tests and docs/leased-journal.md. No invocation control, polling, model access, permission changes or database work.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] For shared journal operations recheck the exact applicable authority, caller cancellation and operation deadline at result release after all cleanup. Enforce the interactive bearer expiry as well as T78 job ownership on their respective paths. Fail with the expected fixed errors and erase any withheld plaintext.
- [ ] Add controlled-clock interactive read tests covering bearer expiry, deadline expiry and caller cancellation during read and outer operation cleanup. Assert withheld bytes are cleared and current authority still succeeds. Keep prior leased capacity, cancellation, original session and independent confirmation regressions.
- [ ] Under T78 job ownership use the committed T55 binding and preserve T17, T60 and T74 limits, authenticated metadata, session separation, exact event identity, company key handling and independent confirmation. Refresh authority around asynchronous operations, respect deadlines and erase owned plaintext. Use only the allowed job purposes for each kind.
- [ ] Test encrypted restart for each permitted job type, a lost write response, exact retry, changed grant, wrong run or tenant, substituted decision, stale lease, missing or corrupt pages, capacity, rejected rollback, cancellation and attempts to substitute interactive access. Keep existing interactive journal tests green.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Review the T55 encrypted storage boundary independently of graph invocation and metering.

- todo — Also depends on M3-T102. Use the job-bound transport without exposing the T78 fence.

- todo — Provide T58 with confirmed output reads and appends for T35 sweep_recovery under the same T55 journal revision as T66. Keep output events separate from the checkpoint record array. See docs/sweep-graphs.md.

- in_progress — Executor assigned the T55 journal via T102 under exact ownership. Include the confirmed output operations for T35 recovery.

- in_review — PR #327 at 6fb0ad1. Hosted run 51615818517 passed. Independent review assigned. Verify T55 and T102 lease binding, T60 pre-decode limits, independent commits and encrypted recovery views.

- changes_requested — Round 1 on PR #327. A direct append can exceed recovery capacity. Synchronous cleanup can cross the deadline before cancellation fires.

- changes_requested — Fix 1 assigned at 6fb0ad1. Require capacity for every leased append, preserve exact retries and verify active ownership after cleanup with controlled-clock coverage.

- in_review — PR #327 at 9e5f14a. Hosted run 51621155854 passed. Independent review assigned. Round 2 covers event and ciphertext capacity, sealed retries and monotonic checks including post-cleanup deadlines.

- changes_requested — Round 2 on PR #327. The operation can time out or the caller can cancel during cleanup while the owner remains live.

- changes_requested — Fix 2 assigned at 9e5f14a. Recheck operation timeout, cancellation and owner at release. Prove withheld plaintext is zeroed in both cases and preserve prior coverage.

- in_review — PR #327 at 2a77ada. Hosted run 51625934245 passed. Independent review assigned. Round 3 checks independent caller cancellation, operation deadline and owner after cleanup, including plaintext erasure.

- changes_requested — Round 3 on PR #327. Interactive reads now have cleanup after the final session check, yet only leased reads discard withheld plaintext on late expiry.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I verified that 2a77ada checks release only for a leased owner after removing the abort handlers on both paths. Reassign PR #327 to protect both readers, since releasing plaintext after expiry would regress T17.

- in_review — PR #327 at ece0d2c. Hosted run 51630156373 passed. Independent review assigned. Round 4 checks the common post-cleanup release guard and withheld buffers for leased and interactive callers.

- in_review — APPROVE. Hosted run 51630156373 passed. Round 4 approved. Verified shared cleanup checks for both authority paths, ciphertext bounds, exact retries and clearing withheld plaintext.

- done — PR #327 squash-merged at ffdafcd. Round 4 approved. Verified shared cleanup checks for both authority paths, ciphertext bounds, exact retries and clearing withheld plaintext.
