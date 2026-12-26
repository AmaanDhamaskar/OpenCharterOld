# M3-T76 Read the authorized approvals inbox and committed decision receipts

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T76-action-inbox-reads |
| Base | milestone/M3 |
| Depends on | T14, T15, T68, T77 |
| Requirements | AG-5, AG-6, AG-9, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Let an authorized administrator discover pending proposals and verify the committed outcome after a lost decision response without another effect or decision.

## Scope

Migration 04652, rollback database tests and docs/agent-inbox-reads.md. T14 decides actions and T68 handles execution. No service-role delegation, broad table access, browser code or new effect paths.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Add narrow read-only RPCs for bounded, stable, tenant-scoped pagination of eligible pending actions and exact review or decision outcome lookup. Check the current authenticated account, session, exact admin grant and workspace and evidence access on every call. Never mint a review or change authority as part of listing. Keep session IDs, lease tokens, content and unrelated records private.
- [ ] Support T44 lost-reply handling. Match company, original action, review, decision and actor. Report approval, rejection, edit and independently reviewed replacement, expiry and execution accurately as permitted by current access. Never substitute the newest action or infer that approval proves execution. Distinguish a missing or rolled-back decision from committed success.
- [ ] Test every role and operation, cross-company access, wrong IDs, stale grant and session, changed or protected sources, keyset paging, expiration, committed approval before and after closure, rejection and edits. Prove the read path cannot decide or execute. Cover RLS for any new storage.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T14 exposes review and decision calls only. T44 needs authorized enumeration and an independent committed receipt read. Serialize this migration before T71.

- todo — Also depends on M3-T77. T30 fences individual jobs. Interactive requests and multiple decisions can reference the same run. T27 needs a shared database owner check that also works across worker processes.

- in_progress — Implement migration 04652 with exact tenant-scoped pending action pagination and independently verifiable decision outcomes. Respect T77 terminal-run eligibility.

- in_review — PR #296 at 89361e7. Hosted run 51520464974 passed. Independent review assigned. Round 1 verifies the approvals inbox and exact reviewed decision outcomes.

- changes_requested — Round 1 on PR #296. Fix 1 queued. Sample expiry in the receipt query and use snapshot visibility for decisions. Prove commit visibility and an overlapping lookup across connections.

- changes_requested — Fix 1 assigned at 89361e7. Use the receipt snapshot for decision visibility and evaluate expiry in that query. Add the requested separate-session and overlapping coverage via the existing disposable scripts/db harness and hosted job. Clarify the approval and execution distinction. Change only unpublished migration 04652, tests, harness and relevant documentation.

- in_review — PR #296 at d80a93a. Hosted run 51530713095 passed. Independent review assigned. Round 2 verifies receipt snapshots during approval and execution. All six race suites and browser tests passed after an earlier Playwright package installation timeout.

- in_review — APPROVE. Hosted run 51530713095 passed. Round 2 approved. Migration 04652 adds pending pages and exact receipt reads for live Compliance admins. Six concurrency suites passed, including rollback, concurrent approval recovery and execution visibility.

- done — PR #296 squash-merged at 239336f. Round 2 approved. Migration 04652 adds pending pages and exact receipt reads for live Compliance admins. Six concurrency suites passed, including rollback, concurrent approval recovery and execution visibility.
