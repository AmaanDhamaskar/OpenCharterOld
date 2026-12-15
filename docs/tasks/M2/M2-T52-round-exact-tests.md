# M2-T52 Verify exact round values when buyer order changes

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T52-round-exact-tests |
| Base | milestone/M2 |
| Depends on | T07, T51 |
| Requirements | EQ-12, EQ-13, EQ-17 |
| Security-sensitive | yes |

## Goal

Apply the T11 test review finding to the remaining T07 comparison of reordered output. Vitest can consider two ExactValue instances with different private fields equal. Existing direct golden outputs already compare ratios.

## Scope

Only packages/equity/src/priced-round.test.ts and a testing note in packages/equity/README.md. Leave calculator code and fixtures unchanged.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Compare every nested exact field of reordered priced-round results including cash targets, ownership ratios, prices, allocations and residuals. Keep all independent golden and conservation checks. Verify that a changed exact amount would fail the comparison even with the same whole shares.
- [ ] Document how to compare ExactValue instances in unit tests and how to compare nested results without accidentally dropping private values. Avoid changes to production serialization and global matchers.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T07, T51.

- in_progress — Executor assigned exact deterministic-order comparison for priced rounds. Keep existing golden and conservation checks and document private field comparison.

- in_review — PR #116 at af944ce. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49277731171 passed. Three independent golden round checks and same-share, different-cash regression passed.

- done — PR #116 squash-merged. Reordered output tests now include all exact nested components.
