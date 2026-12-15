# M2-T64 Resolve OCF v1 vesting conditions by security

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T64-vesting-conditions |
| Base | milestone/M2 |
| Depends on | T02, T15 |
| Requirements | EQ-4, EQ-7, EQ-10, EQ-17 |
| Security-sensitive | yes |

## Goal

Evaluate condition graphs and produce dated tranches and unresolved events for T18.

## Scope

New internal packages/equity v1 vesting conditions module, its fixtures and tests and docs/vesting-conditions.md. No package exports, v2 templates, acceleration or app changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use the T15 snapshot and T02 exact quantities. Resolve explicit starts, absolute and relative times, days and calendar months, cliffs, portions, remainders, quantity conditions and recorded events scoped to this security. Apply defined allocation rules. Reject unsupported combinations explicitly. Keep calculations bounded. Return original grant and condition identities with dates, quantities and unresolved portions.
- [ ] Hand-check multiple grants sharing a template, skipped events, cutoff dates, 29 February, month ends, residuals, branches, missing dependencies, duplicate events, invalid allocation or frequency and excessive expansion. Document the internal contract for T18.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Rewritten scope after round 3

I read the full implementation, fixtures, tests and fixes through b6a015f. The two remaining errors can change the validity of a schedule or the identity of a recipient tranche. Keep this task open. Preserve all seven allocation modes and isolate the two remaining graph rules in internal helpers as needed.

- [ ] Propagate latest dates from fixed or recorded descendants through prerequisites and respect both ends of the possible date range when assessing relative installments. An unknown start stays unresolved even if its dates are constrained. Reject inconsistent ranges. Explicitly reject unsupported cases when a safe resolution exceeds a documented bound.
- [ ] Preserve feasible same-day preferences across intervening conflicts. Hard prerequisites win. Resolve competing preferences deterministically and locally, with bounded work. Verify the three-sibling example in round 3 including the exact one-share allocation and order under permutations. Recheck both earlier rounds and document any supported-domain limits. Require fresh independent review.

## Log

- todo — Wait for T02, T15.

- in_progress — Executor assigned v1 vesting graphs. Derive exact tranches per security including explicit starts, events and relative schedules. T18 owns downstream accelerations.

- in_review — PR #131 at 906bdeb. Fresh independent review assigned.

- changes_requested — Round 1 identified incorrect sibling priority and impossible dates obscured by unresolved prerequisites.

- changes_requested — Fix 1 assigned. Preserve declared sibling order among payable conditions, propagate date bounds through unresolved conditions, and test the ancestry limit.

- in_review — PR #131 at 2d9d5ed. Fix 1 adjusts same-day priority and lower bounds. Independent second review assigned.

- changes_requested — Round 2 blocked on relative dates behind missing evidence and unrelated sibling conflicts changing allocations.

- changes_requested — Fix 2 assigned. Propagate scheduled dates through blocked gates and resolve competing priority locally without losing other same-day orders.

- in_review — PR #131 at 63fbc0a. Fix 2 propagates relative bounds and isolates preferences by date. Third independent review assigned.

- changes_requested — Round 3 blocked. Rewritten after personal review of the complete change. Two bounded ordering fixes queued.

- changes_requested — Rewritten scope assigned. Use fixed descendant constraints on unresolved anchors and preserve all compatible sibling preferences under bounded conflict resolution.

- in_review — PR #131 at 4ca35b8. Rewritten scope submitted for independent review. Fixed descendant dates constrain earlier pending installments and same-day ties preserve feasible sibling order.

- changes_requested — Round 4 verified the dates, allocations and sibling permutations. I checked 3d4ec72. One small conflict still expands all same-day lists and can exhaust the limit for 450 unrelated siblings.

- changes_requested — First fix to rewritten scope assigned. Localize preference expansion, keep global ordering and resource limits, test the unrelated group and clarify the start anchor.

- in_review — PR #131 at dc3cd83. Conflicts are isolated by prerequisite and preference group. Regression checks 450 independent sibling allocations in order. Fifth independent review assigned.

- in_review — APPROVE. Hosted run 49327209360 passed. Independent comparisons passed for 1,200 calendar graphs, 260 same-day allocation graphs, seven allocation modes and 450 unrelated siblings.

- done — PR #131 squash-merged. Condition vesting approved in round 5. Bounded date ranges and priority resolution verified. T18 composes both engines.
