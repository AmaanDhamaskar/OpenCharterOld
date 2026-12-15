# M2-T105 Reconcile SAFE conversion, pool and cash ownership stages

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T105-safe-ownership |
| Base | milestone/M2 |
| Depends on | T03, T50, T93 |
| Requirements | EQ-12, EQ-13, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Bridge T50 to the immutable T93 opening balances and each intermediate snapshot needed for the published simulator examples.

## Scope

Internal packages/equity module for SAFE ownership, its tests and docs/safe-ownership.md. Reuse T50, T93 and unchanged golden cases. No edits to other calculators, public exports, UI, storage or network.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Use one confirmed opening balance and currency. Derive capitalization, existing participant balances and the fixed pool destination from it, including participants whose only interest is converting SAFEs. Support either valuation basis by exact normalization to pre-money. Preserve T50 assumptions, MFN choices, traces, prices, residuals and whole issuance. Reject unsupported combinations, pool identity collisions and inconsistent inputs.
- [ ] Apply conversions, fixed increase and allocated cash once in sequence, with T93 holder and class reconciliation at each stage. Handle several instruments of one holder or class, zero quantities and new buyers. Verify agreement with the combined T50 deltas. Keep pool, conversion and unplaced cash quantities distinct.
- [ ] Verify both T03 published cases including participation from unchanged expectations using production calculators. Check exact stage totals, prices, basis normalization, order independence, immutable inputs and invalid cases. No golden-specific branching.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T50 and T93 require intermediate ownership snapshots for both T03 cases. Separate the SAFE route from T40 orchestration and T100 pool targets.

- in_progress — Assigned the internal SAFE stage composition. Keep T03 expectations unchanged and public API work with T40.

- in_review — PR #178 at 5af65f1. Hosted run 49477477054 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49477477054 passed. Verified both published cases through each stage. Series A closes at 17,946,273 shares and Series Seed at 16,724,582.

- done — PR #178 squash-merged at 974c6e5. Verified both published cases through each stage. Series A closes at 17,946,273 shares and Series Seed at 16,724,582.
