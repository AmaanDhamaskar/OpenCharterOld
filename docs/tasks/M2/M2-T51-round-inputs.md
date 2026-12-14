# M2-T51 Use one validated snapshot of priced round terms

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T51-round-inputs |
| Base | milestone/M2 |
| Depends on | T07 |
| Requirements | EQ-12, EQ-13, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Close a changing-property gap reproduced during the T10 review follow-up. A class getter returning A then an empty string and a participation mode returning included twice then an unknown value bypassed T07 validation. All 50 shares went to the remainder buyer, omitting a 50% participant, and the class ID came back empty.

## Scope

Only packages/equity/src/priced-round.ts, matching tests and docs/priced-round.md. Do not change the pricing rules, public API or existing golden expectations.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Capture and validate one bounded stable set of inputs before calculation. Never read an unchecked value again from a live term or list. Reject unknown or contradictory financial terms, malformed nested records, sparse or over-limit lists and unintended inherited values. Retain support for frozen ordinary values. Keep the module pure and diagnostics free of input data.
- [ ] Test the reproduced class and inclusion case with 100 pricing shares, 100 pre-money and 50 investment. Require denial or the exact checked 25/25 split with the original class. Exercise changing nested values, conflicting terms, untrusted collection behavior and regular golden cases. Check individual buyer and total allocations.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T07.

- in_progress — Executor assigned the reproduced T07 changing-input issue. Keep original pricing and allocation conventions, reject unsupported terms, capture stable values before calculation.

- in_review — PR #110 at ae46418. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49269741248 passed. Three exact golden rounds and the 25/25 split verified. Changing getters rejected without invocation.

- done — PR #110 squash-merged. Validated snapshot and dense lists preserve T07 pricing and prevent changed terms.
