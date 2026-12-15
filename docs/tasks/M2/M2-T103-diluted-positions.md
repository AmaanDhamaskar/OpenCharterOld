# M2-T103 Reconcile fully diluted positions across stock, rights and reserves

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T103-diluted-positions |
| Base | milestone/M2 |
| Depends on | T17, T19, T74, T75, T87 |
| Requirements | EQ-3, EQ-4, EQ-6, EQ-9, EQ-17 |
| Security-sensitive | yes |

## Goal

Supply T20 with one reconciled fully diluted view using the same dated instrument, plan, award, conversion and warrant replay results.

## Scope

One internal packages/equity module, tests, golden fixtures and docs/diluted-positions.md. Read existing replay results. No changes to replay, public exports, UI or simulation.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Under a documented explicit policy, retain stock, outstanding awards, unsettled stock deliveries, exact warrant rights and available plan reserves once each. Preserve holder and source class, a distinct available bucket, source IDs, original units and the T87 reporting basis. Separate unpriced instruments. Never assume a conversion price, class or negative issuance.
- [ ] Reconcile both holder and class rows to the same overall total. Withhold complete percentages for missing required quantities, unresolved terms, incompatible classes, overdrawn reserves or unsupported precision. Avoid repeated history scans and bound work. Keep individual known entries visible and return reasons for incomplete views.
- [ ] Use hand-derived cases for the fictional Lumen 10,000,000 total, exercise and release without double counting, class normalization, unknown and expired rights, unresolved reserves, zero and large counts and deterministic input order.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate the diluted calculation from T20 cap table assembly and the remaining stock views.

- in_progress — Assigned the internal diluted view with no public export changes. Reuse T87 normalization and dated histories.

- in_review — PR #177 at f854686. Hosted run 49475987152 passed. Fresh independent review assigned.

- changes_requested — Round 1 requires reducing ownership percentages before enforcing the final 512-digit component limit.

- changes_requested — Fix 1 assigned to cover representable percentages with oversized intermediate ratios. Keep the final numeric bounds.

- in_review — PR #177 at d4e378c. Hosted run 49478448870 passed. Round 2 assigned to verify percentage reduction and final precision bounds. Workspace retry succeeded after Supabase startup failed.

- in_review — APPROVE. Hosted run 49478448870 passed. Round 2 verified Lumen’s 10,000,000 shares, 41 mixed-class equivalents at three cutoffs, and both percentage precision boundaries.

- done — PR #177 squash-merged at ff630cb. Round 2 verified Lumen’s 10,000,000 shares, 41 mixed-class equivalents at three cutoffs, and both percentage precision boundaries.
