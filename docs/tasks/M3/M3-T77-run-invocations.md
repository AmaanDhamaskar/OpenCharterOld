# M3-T77 Serialize worker invocations on the same agent run

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T77-run-invocations |
| Base | milestone/M3 |
| Depends on | T07, T08, T30, T68 |
| Requirements | AG-1, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Protect one active graph invocation per company and run even when separate jobs refer to different decisions for the same original proposal chain.

## Scope

Migration 04651, rollback tests and docs/agent-invocations.md. No provider or effect implementation. Preserve T30 job authority, T68 execution and interactive grant checks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Supply narrowly scoped worker-only acquisition, verification and release for one active invocation per company and run. Require exact live original session and grant for interactive calls or the exact active T30 lease for a background call. Never confer read, model or action permissions. Keep authority checks and lock order consistent. Store only necessary metadata and a digest of any secret fence.
- [ ] Bound ownership in time with the database clock, never longer than the underlying job lease. Recheck after lock waits. Deny a second owner even with a different action job on the same run. Preserve crash recovery after expiry. A superseded token cannot release or finish. Give the owner a guarded way to progress run state, preserving interrupted history and completed action receipts without reopening a terminal run. Document interaction with T30 and T55.
- [ ] Test RLS for every operation and role on any added storage, cross-company or run confusion, competing owners, loss of grant, session and lease, expiration and replacement, retry after missing response, terminal state and direct access denial. Verify the returned fence by a separate request before dispatch.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T30 fences individual jobs. Interactive requests and multiple decisions can reference the same run. T27 needs a shared database owner check that also works across worker processes.

- in_progress — Own migration 04651 only. Prove shared, expiring invocation ownership across interactive sessions and individual job leases. T78 binds the worker.

- in_review — PR #293 at 1a49e74. Hosted run 49724831056 passed. Independent review assigned. Review migration 04651, original session binding, concurrent ownership and guarded release or finish.

- in_review — PR #293 at 1a49e74. Fresh reviewer assigned to resume round 1 after session interruption. CI passed, no verdict recovered.

- changes_requested — Round 1 on PR #293. A failed or cancelled run can strand a committed sibling receipt. Direct RLS and separate transaction tests are missing.

- changes_requested — Fix 1 assigned at 1a49e74. Guard terminal transitions, prove sibling recovery and exercise RLS under rollback-only grants. Include the separate-connection race in the existing disposable scripts/db harness and hosted job, preserving earlier cases. Migration 04651 is unpublished on the milestone. Do not edit earlier migrations.

- in_review — PR #293 at a8ddd25. Hosted run 51511615626 passed. Independent review assigned. Round 2 verifies sibling recovery, RLS behavior and committed ownership across connections.

- changes_requested — Round 2 on PR #293. The T14 decision lock and the worker finish lock can overlap, allowing a valid decision to lose its continuation.

- changes_requested — Fix 2 assigned at a8ddd25. Serialize the T14 decision and run finish in the existing authority order within unpublished migration 04651. Check run eligibility and test both commit orders with separate connections in the invocation harness. Preserve original receipt recovery, edits, RLS and all prior regressions.

- changes_requested — Automatic approval review rejected tree creation because it could not verify authorization for the destination. No branch change. Verified connected GitHub owner, public repo ID 1479715994 and PR #293 head repo ID match. Reassess under the owner’s explicit build and push instructions using only published inputs on this same task branch.

- in_review — PR #293 at 2946d37. Hosted run 51516071819 passed. Independent review queued for the next slot. Round 3 checks both decision and finish commit orders after the same-repository publication block was resolved.

- in_review — PR #293 at 2946d37. Independent review assigned for round 3. Both commit orders passed in hosted run 51516071819.

- in_review — APPROVE. Hosted run 51516071819 passed. Round 3 approved. Verified invocation ownership, RLS, sibling receipt recovery, expiry under lock and both decision and cancellation commit orders in isolated sessions.

- done — PR #293 squash-merged at 954512b. Round 3 approved. Verified invocation ownership, RLS, sibling receipt recovery, expiry under lock and both decision and cancellation commit orders in isolated sessions.
