# M2-T15 Verify ledger object references and deterministic replay order

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T15-ocf-relationships |
| Base | milestone/M2 |
| Depends on | T05 |
| Requirements | EQ-1, EQ-2, EQ-3, EQ-4, EQ-11 |
| Security-sensitive | yes |

## Goal

Define a pure checked index of schema-validated OCF objects and consistent ordering for dated transactions.

## Scope

Only internal packages/equity OCF reference and ordering modules, tests and docs/ocf-references.md. No shared package entry, storage, mutation or quantitative formulas.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T05 validation. Enforce one issuer, unique IDs, type-correct references to holders, class, plan, valuation, financing, vesting, parent and resulting securities where present. Distinguish OCF IDs from tenant IDs and security IDs from transaction IDs. Check cycles, duplicate or inconsistent parent/result edges and unsupported transaction kinds explicitly. Preserve authoritative inputs. Do not fetch document URLs.
- [ ] Resolve same-date ordering by applicable dependencies and stable documented tie-breaks. Never use future data in a past snapshot. Include synthetic golden and negative cases for broken references, mixed record types, ordering and bounds.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Rewritten scope after round 3

I read the original diff and both fixes through 7a392ce. The explicit include_this_security rule means an output can be part of its own conversion basis. An unconditional dependency creates a false cycle. Plan eligibility alone does not establish that a settlement belongs to its source plan, and TX_STOCK_CONVERSION currently bypasses every result target check. No merge until these issues have independent approval.

Limit the next implementation to conversion and award outputs and their tests and documentation. Treat a conversion's included resulting shares as recorded capitalization evidence. Retain date checks and independent same-day issuance dependencies. Consider simultaneous conversions when include_other_converting_securities applies. Never suppress a genuine ancestry cycle. Replace the false cycle fixture with a genuine cycle and prove the post-money case from the review. Preserve the effective plan on settlement without requiring an omitted field. Reject conflicting plans even if both allow the class. Check explicit conversion targets whenever determinate without inventing future-round rights. Exercise inherited plans, release, exercise and allowed and forbidden stock conversion classes. Keep all prior guarantees. T16 and T17 own quantities.

## Log

- todo — Wait for T05.

- in_progress — Executor assigned the internal reference and replay index. Keep one issuer, distinct ID domains, typed links and deterministic ordering. No shared API or arithmetic changes.

- in_review — PR #114 at 36d1de0. Fresh independent review assigned.

- changes_requested — Round 1 found rejected award returns, missing concrete vesting dependencies and a balance changing plans without an explicit return.

- changes_requested — Fix 1 assigned. Support plan-backed award returns and transitive vesting order per security. Preserve the original plan on balances and allow explicit returns to a different plan.

- in_review — PR #114 at aa6e389. Fix 1 covers award returns, plan preservation and transitive vesting order. Independent second review assigned.

- changes_requested — Round 2 verified vesting order on 80 graphs. Remaining gaps affect planless balances, award class eligibility and same-day capitalization dependencies.

- changes_requested — Fix 2 assigned. Preserve absence of a plan on balances, enforce plan class eligibility for both exercise and release including inherited plans, and order explicitly included capitalization securities before conversion.

- in_review — PR #114 at a41c46f. Fix 2 preserves planless balances, validates settlement class eligibility and orders explicitly included capitalization. All 46 index tests passed. Independent third review assigned.

- changes_requested — Round 3 blocked. After personal review of both fixes and pinned schemas, rewrote the remaining scope for output relationships. Retain the existing reference and replay checks.

- changes_requested — Rewritten task assigned for round 4. Check capitalization evidence separately from parentage, settlement plan continuity and determinate conversion classes.

- in_review — PR #114 at df171e8. Rewritten scope covers same-day conversion evidence, plan continuity and determinate class targets. All 50 index tests passed. Independent fourth review assigned.

- changes_requested — Round 4 confirmed replay on 300 graphs and the SAFE example. Blocked on a Node 24 import and a selected trigger with mixed rights.

- changes_requested — Rewritten scope fix 1 assigned. Check the documented entry with native Node 24 and permit explicit future-round rights on a trigger that also names a known class. Retain fixed-only denial.

- in_review — PR #114 at cb9a363. Native Node 24 import and mixed-trigger regressions passed. Independent fifth review assigned.

- changes_requested — Round 5 confirmed the runtime import and 500 ordering graphs. A transferred award can evade its original plan restrictions.

- changes_requested — Rewritten scope fix 2 assigned. Preserve the effective plan or absence of one through every award transfer result. Test subsequent exercise and release, including multi-step and partial transfers.

- in_review — PR #114 at 16638f1. Fix 2 of rewritten task covers all award transfer aliases and their downstream exercise and release eligibility. Independent sixth review assigned.

- in_review — Round 6 review running. Hosted run 49298739552 saw no calls in the independent worker restart test. Retrying and tracking test port allocation separately in T70.

- in_review — APPROVE. Hosted run 49298739552 passed. Successful retry. T70 addresses the unrelated startup test. Independent Node 24 cases and 600 ordering graphs passed.

- done — PR #114 squash-merged. Round 6 approval. Award transfers preserve plan restrictions. T70 tracks worker restart test isolation.
