# M3-T92 Resume the approved graph under an exact decision lease

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T92-decision-continuation |
| Base | milestone/M3 |
| Depends on | T26, T29, T58, T68, T78, T91, T101, T108 |
| Requirements | AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Connect the encrypted graph to a background decision job without using an interactive bearer.

## Scope

Private apps/worker/src/agent/resume, the shared decision lineage read in apps/worker/src/agent/jobs and invocations, targeted tests and docs/decision-continuation.md. No new effect path, polling, migration or web route.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Under T78, bind T58 journal recovery and the authenticated pause to the exact T68 decision resolution before T26 can execute. Preserve T26 receipt verification and redaction. Treat an edit as terminal for the original action. Ensure replacements need a distinct approval and job and can complete without supplying an answer to an unrelated pause. Keep settlement consistent with T77 even if related jobs arrive out of order.
- [ ] Exercise the actual T29 graph and T26 adapter with synthetic leased jobs. Cover a decision that arrives before a durable pause, restart with a committed execution but missing reply, cancellation, expiration, rejection, edit followed by a separate approval, wrong job, lease loss, revoked authority and mismatched history. Confirm the ordered encrypted record through the result, with no duplicate effect or credentials. Document safe handling and recovery of interrupted, partial and terminal runs.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T27 currently binds interactive sessions. T58 must supply the leased checkpoint path before wiring production continuation.

- todo — Use the real T29 and T26 contracts. Include an approval that expires between the graph decision lookup and execution. Prove no effect and the correct terminal outcome, as requested by T29 review.

- todo — Also depends on M3-T101. Verify the current decision against the authenticated root and exact edit chain. Release intermediate owners and settle only their jobs while another decision needs history.

- todo — Bind T101 to the private job owner. Keep the invocation fence out of graph state.

- todo — Also depends on M3-T108. Use the T108 decision owner and atomic settlement path. Exercise both claim orders and no second job settlement by the poller.

- todo — T108 owns the T101 transport and T107 settlement under the exact invocation. T92 verifies the graph and durable result.

- in_progress — Use T58 and T108 to resume the exact T29 pause and verify the durable outcome. Require separate replacement approval and T26 execution confirmation. Cover both decision orders and expiry after resolution.

- in_review — PR #346 at d3bad05. Hosted run 51682815559 passed. Independent review assigned. Round 1 checks root pause, separately approved replacements and recovery after interrupted execution.

- changes_requested — Round 1 on PR #346. Expiry between lineage reads can escape journaling. A mismatched approval task or unfinished graph can pass the history check.

- changes_requested — Fix 1 assigned at d3bad05. Resolve expiry under verified ownership. Check the actual T29 approval task and terminal graph state. Test tampered anchors and expiry during refresh.

- in_review — PR #346 at d149add. Hosted run 51686736052 passed. Independent review assigned. Round 2 checks approval task identity, terminal graph state and expiry between the two resolution reads.

- changes_requested — Round 2 on PR #346. Graph checks resolved. The initial T58 lineage read still misses expiry between T68 and T101.

- changes_requested — Fix 2 assigned at d149add. Handle the approved-to-expired transition in the shared owner-bound read, including the first call before T92. Test that expiry is durable with no effect. Keep all other mismatches denied.

- in_review — PR #346 at f67613b. Hosted run 51689752513 passed. Independent review assigned. Round 3 checks exact expiry during initial resolution and refresh, and denial of any other mismatch.

- in_review — APPROVE. Hosted run 51689752513 passed. Round 3 approved. Verified exact pause, terminal state and durable expiry on both reads with no dispatch. Both replacement claim orders passed.

- done — PR #346 squash-merged at 106cc5c. Round 3 approved. Verified exact pause, terminal state and durable expiry on both reads with no dispatch. Both replacement claim orders passed.
