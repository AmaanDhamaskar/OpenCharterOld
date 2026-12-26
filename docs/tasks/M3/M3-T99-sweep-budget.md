# M3-T99 Bind metered explanation calls to an authorized sweep job

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T99-sweep-budget |
| Base | milestone/M3 |
| Depends on | T18, T22, T56, T57, T62, T78, T98, T102, T110 |
| Requirements | AG-3, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Keep scheduled explanations within the same verified spend controls as interactive calls.

## Scope

Private apps/worker/src/agent budget, the T78 private guard and transport for the two T56 calls and a bounded T57 enrollment check only, and internal model registry integration, tests and docs/sweep-budget.md. No polling, provider changes, SQL, runtime startup or new route.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind only the exact active sweep to T56 under T78. Reuse the guarded T18, T22 and T62 mechanisms with the original settings and call identity, exact charges, durable receipt confirmation and conservative settlement. Enforce one dispatch at most. Refuse decision and interactive jobs, stale leases and substituted grants. Never accept an interactive bearer as job authority.
- [ ] Test with mocked providers and realistic RPC replies. Exercise budget denial, loss of authority around awaits, duplicate reservation, restart, uncertain transport, invalid usage, overrun, cancellation, settlement failure and rollback. Verify the halt spans configured routes and credentials never enter durable state or diagnostics.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Split T56 worker metering from T58 leased invocation so both receive focused security reviews.

- todo — Also depends on M3-T110. Use the T110 internal preparation through the existing T22 registry bridge at apps/worker/src/agent/models/index.ts. Never weaken the interactive-only guard.

- todo — Follow T102 for private fence injection. Only the exact verified sweep owner can issue T56 operations. Use the whole company's shared ceiling and T35 stable call ID.

- todo — Wait for T98 changes to the same T78 transport. Pin the T110 drafting settings and operation ID throughout reservation, dispatch and settlement.

- in_progress — Bind T110 preparation to T56 through T78. Verify exact sweep authority and shared spend controls through settlement.

- in_review — PR #333 at 913afee. Hosted run 51637393115 passed. Independent review assigned. Check exact T78 ownership, private T56 billing, T110 settings, one provider dispatch and durable settlement. T112 and T58 will supply verified T57 data.

- changes_requested — Round 1 on PR #333. Reject substitution on first bind. Keep optional explanation cancellation and deadlines distinct from loss of T78 ownership.

- changes_requested — Round 1 scope clarification. Verify the exact enrollment from T57 inside the private guard before first bind. T112 retains full pagination, review reads and reuse of this verified binding. Keep the existing strict limits for other operations.

- changes_requested — Fix 1 assigned at 913afee. Verify the first binding independently via T57. Isolate accounting cancellation, await cleanup and prove deterministic fallback under a live T78 owner.

- in_review — PR #333 at de28c95. Hosted run 51641704016 passed. Independent review assigned. Round 2 verifies first-use T57 enrollment and continued ownership after canceled or timed-out reservation confirmation.

- changes_requested — Round 2 on PR #333. T56 receipts permit fractional JSON that rounds to an exact token or charge count.

- changes_requested — Fix 2 assigned at de28c95. Use T62 exact integer decoding for T56 budget operations. Test raw malformed amounts before dispatch and output without weakening other response boundaries.

- in_review — PR #333 at d688e8e. Hosted run 51645450404 passed. Independent review assigned. Round 3 checks exact-integer T56 receipt decoding before both provider dispatch and output.

- in_review — APPROVE. Hosted run 51645450404 passed. Round 3 approved. Verified T57 enrollment before first use, exact T56 charges and fallback under live T78 ownership after optional cancellation.

- done — PR #333 squash-merged at 207ce77. Round 3 approved. Verified T57 enrollment before first use, exact T56 charges and fallback under live T78 ownership after optional cancellation.
