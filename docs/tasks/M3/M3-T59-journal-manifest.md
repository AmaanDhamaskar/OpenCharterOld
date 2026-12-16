# M3-T59 Discover committed journal entries for restart

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T59-journal-manifest |
| Base | milestone/M3 |
| Depends on | T08, T10 |
| Requirements | AG-1, AG-5, AG-9 |
| Security-sensitive | yes |

## Goal

Recover the trusted journal sequence and payload bindings after losing all in-memory receipts.

## Scope

Migration 04250, rollback tests and docs/agent-journal-manifest.md. Only a private worker operation over the T08 journal. Keep the encrypted event and run formats intact.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require the verified interactive actor and exact run binding with T08 live authority. Return a bounded page of ordered metadata including immutable payload IDs and purposes, with the committed last sequence from the same database snapshot. Support pinning a prefix for paging and a final check for later appends. Distinguish empty, partial and terminal histories. No user grants, bearer tokens or content in the manifest.
- [ ] Prove denial of wrong tenant, role, actor, task, stale membership and expired session. Exercise multiple pages, rollout over existing events, rollback, malformed cursors and append between pages. Keep direct journal access denied. Test every operation and role with RLS on any new storage.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The T08 encrypted event reader cannot establish the last expected sequence after process loss. T17 requires independently verified descriptors for omission checks.

- in_progress — Exclusive migration 04250 for interactive journal recovery. Reuse T08 authority checks and verify snapshot consistency, paging and rollback. No reset, drop or truncate.

- in_review — PR #269 at f98c82c. Hosted run 49689145564 passed. Independent review assigned. Verify exclusive worker access, the pinned manifest and committed head across appends, restart and rollout.

- in_review — APPROVE. Hosted run 49689145564 passed. Round 1 approved. Snapshot paging and recovery tested against both an in-flight append and existing committed encrypted history.

- done — PR #269 squash-merged at 3edcf67. Round 1 approved. Snapshot paging and recovery tested against both an in-flight append and existing committed encrypted history.
