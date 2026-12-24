# M3-T107 Atomically release and settle an intermediate decision job

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T107-decision-settlement |
| Base | milestone/M3 |
| Depends on | T57, T68, T77, T101 |
| Requirements | AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Prevent two decision workers from each treating the other as unfinished and leaving a run active after all decided work completes.

## Scope

Migration 05150, rollback and deterministic overlap tests using existing disposable database infrastructure, docs/decision-lineage.md. Preserve all existing grants and separate T77 and T30 APIs. No new execution authority.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Provide a service-only operation for a decision job with the same leased T101 authority. Verify the exact claim, action, decision and fence after waits. Recheck remaining work inside the transaction. Release T77 and complete this job via T30 together only for an intermediate outcome. Permit terminal success through T77 only after the caller has verified durable completion and no sibling or eligible replacement remains. Reject a stale expectation safely. Never produce, authorize, execute or settle a different decision.
- [ ] Test both job orders, release and completion visibility to a competing claimant, an undecided replacement, expired leases, lost replies, changed grants, sibling state changes, wrong roles, tenant or binding mismatch and rollback on partial failure. Ensure no terminal success locks a sibling out of the journal. Document handling of expiry without a new decision.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate T77 release and T30 completion let a sibling acquire between commits. Both workers can observe remaining work, then leave a running run with no jobs. Serialize the two operations.

- todo — Update docs/decision-lineage.md to describe the release and settlement interval identified in T101 review and how atomic completion closes it.

- in_progress — Executor assigned migration 05150. Close the gap between T77 release and T30 completion for intermediate decisions.

- in_review — PR #330 at 2ec88af. Hosted run 51625086088 passed. Independent review assigned. Verify atomic T77 and T30 writes, both decision orders, rollback, stale expectations and the new race suite.

- changes_requested — Round 1 on PR #330. T30 can cancel a sibling after an authority loss without the run lock, permitting stale intermediate settlement.

- changes_requested — Fix 1 assigned at 2ec88af. Serialize cancellation and settlement, test distinct reviewers on two connections, and document expiry at the locked read.

- in_review — PR #330 at 971b163. Hosted run 51629174103 passed. Independent review assigned. Round 2 covers serialized revoked reviewer cancellation, visibility and stale expectation denial.

- in_review — APPROVE. Hosted run 51629174103 passed. Round 2 approved. Verified atomic settlement with competing jobs and a revoked reviewer. T51 should document reconciliation when the last sibling is canceled after intermediate settlement.

- done — PR #330 squash-merged at e12ab57. Round 2 approved. Verified atomic settlement with competing jobs and a revoked reviewer. T51 should document reconciliation when the last sibling is canceled after intermediate settlement.
