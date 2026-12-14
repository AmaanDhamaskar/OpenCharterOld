# M2-T50 Reconcile SAFE conversions and priced financing allocations

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T50-safe-financing |
| Base | milestone/M2 |
| Depends on | T03, T07, T08, T51 |
| Requirements | EQ-12, EQ-13, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Use the production calculators together for a financing with a fixed pool increase, including the two independent published cases.

## Scope

Internal financing composition, tests and docs/safe-financing.md in packages/equity and docs. Do not edit T03 golden expectations, other engine implementations or public exports.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Provide one pure operation for T40 to calculate SAFE conversion and cash allocation. Use exact coherent capitalization, valuation and price inputs for both steps. Include the explicit pool increase in pricing and use the confirmed pre-increase basis where required for participation. Detect incompatible assumptions. Return the exact conversions, allocations, unissued fractions, remaining cash, and holder and class deltas.
- [ ] Run both T03 fixtures end to end from input fields alone and compare exact conversion and financing results with the independent expectations, including SAFE B participation in each round. Check altered inputs, rejection of inconsistent totals, immutable inputs, deterministic order and conservation. Avoid scenario-specific calculation branches.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T03, T07, T08.

- todo — Use the hardened T07 calculator after T51. Test the two T03 examples and changing inputs without reading live terms after validation.

- in_progress — Executor assigned the T07 and T08 financing composition. Verify all T03 outputs using actual ratio components and unchanged independent expectations. No public exports.

- in_review — PR #117 at ecfead2. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49277902390 passed. Both published examples verified end to end with SAFE B allocated 448,656 and 344,596 additional shares, respectively.

- done — PR #117 squash-merged. T07 and T08 use the same exact quote and the pre-increase participation basis. Holder and class deltas reconciled.
