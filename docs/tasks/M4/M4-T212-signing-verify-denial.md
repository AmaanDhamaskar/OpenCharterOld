# M4-T212 Apply one unequal comparison and rotate only eligible retry proofs

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T212-signing-verify-denial |
| Base | milestone/M4 |
| Depends on | T35, T42, T87, T88, T112, T155, T184, T194, T195, T196, T197 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Give T198 a private denial writer with an exact T42 charge and a fresh proof generation for the same challenge. Keep the T196 deferred commit prohibition intact until T198.

## Scope

Private invoker migration 20261201005685 in supabase/migrations/, synthetic tests under supabase/tests/ and scripts/db/ and docs/signing-code-receipts.md. No activation, new tables, applied migration edits, runtime grants, real data, browser or session changes. Reuse the disposable offline PostgreSQL harness and T87 fixed diagnostics.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Allow only the exact T194 unequal result for the pending T196 preparation and committed T195 admission. Check the same transaction, backend, login, continuation, locked scope, challenge state, versions, operative deadlines, counters and candidate. Keep browser secrets and presented credentials out of SQL. Only T198 will permit a commit.
- [ ] Increment the exact T35 count once, charge T42 once and insert one plain T112 metered denial. Include the fifth failure. Check rolling T42 eligibility at fresh database time because failures can age out after prepare. Require a T194 candidate while the individual challenge has attempts left but install it only when both post-charge budgets and deadlines permit it. No usable retry on exhaustion.
- [ ] Respect the T184 guard and sequence constraints. Permit exactly one generation advance under the matching new denial. Preserve the original retirement time, fence all earlier proofs, never reopen the retained source, never decrease the sequence high-water mark and reject wraparound. Keep T184 continuation controls intact. Require the exact T155 next context and four distinct fresh verifiers. Check later T195 admission uses the new slot only.
- [ ] Use real T196 prepare and rollback-only checks for both purposes. Include initial and rotated generations, exhausted individual and shared budgets, aging, stale or mismatched comparisons, changed or reused proofs, duplicate writes and interrupted effects. Prove the deferred guard still rejects commit. Document the private interface and remaining T198 and T88 requirements.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate retry rotation and its metering from the commit guard and session branch.

- in_progress — Implement the T194 unequal outcome under the T196 locks. Retain the deferred guard until T198.

- in_review — PR #599 at a5e4773. Hosted run 52667189260 passed. Independent review assigned. Verify the exact metered denial, remaining retry eligibility and permanent source retirement before T198.

- in_review — PR #599 at a5e4773. Automated cybersecurity screening interrupted round 1 after workspace rerun 162997824567 started. Await the same reviewer's read-only assessment of the published task and existing checks before merging.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #599. The independent review resumed read-only and requires a direct check of the T112 receipt prerequisite.

- changes_requested — Fix 1 assigned at a5e4773. Prove on the rollback fixture that only the matching denial allows an otherwise eligible retired-slot advance. Isolate the receipt condition and assert unchanged state on denial.

- in_review — PR #599 at 636d0cf. Hosted run 52672499252 passed. Independent review assigned. Round 2 checks identical retry effects before and after the required T112 receipt.

- in_review — APPROVE. Round 2 on PR #599. Round 2 approved. Receipt-dependent retry rotation keeps the source retired. The complete T198 finish is still required for commit.

- done — PR #599 squash-merged at 07209be. Round 2 approved. Receipt-dependent retry rotation keeps the source retired. The complete T198 finish is still required for commit.
