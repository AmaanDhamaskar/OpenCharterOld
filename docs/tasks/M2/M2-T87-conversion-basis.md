# M2-T87 Normalize share positions for as-converted reporting

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T87-conversion-basis |
| Base | milestone/M2 |
| Depends on | T16, T62 |
| Requirements | EQ-3, EQ-4, EQ-9, EQ-17 |
| Security-sensitive | yes |

## Goal

Give T20 a single documented basis for converting quantities into comparable units without silently assigning rates.

## Scope

Internal packages/equity as-converted calculation, tests, golden cases and docs/conversion-basis.md. Consume the existing T16 positions and T62 terms. No changes to stock replay, public exports, UI or simulator.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Resolve the reporting basis explicitly. Use effective conversion rights, exact ratios, stated rounding and stable source IDs for applicable stock positions. Provide a reusable quantity lookup for T20 to apply to rights with known target classes. Preserve original units. Report indeterminate units or incompatible bases explicitly, with no guessed rate or misleading complete percentage. Bound repeated lookups and avoid an all-pairs scan.
- [ ] Hand-check non-unit ratios, multiple positions with fractional entitlements, same-day effective adjustments, ambiguous and missing targets, multiple common classes, unresolved terms, split histories, empty positions, large values and source immutability. Explain the difference between a reporting equivalent and an actual stock conversion.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T16, T62.

- in_progress — Executor assigned dated conversion basis for T20. Use T62 terms and T16 positions without changing either module. Explicitly report unresolved or incomparable quantities.

- in_review — PR #159 at b1f0d73. Fresh independent review assigned.

- changes_requested — Review 1 verified all golden totals. Large exact fractions can yield different availability depending on accumulation order. Fix queued for the next executor slot.

- changes_requested — Fix 1 assigned. Use a bounded order-independent exact sum with cancellation, apply component limits to the reduced final value and test permutations of securities and quantities. No shared arithmetic API changes.

- changes_requested — Fix 1 reassigned on PR #159 at b1f0d73. Sum exact entitlements independently of order and bound intermediate work.

- in_review — PR #159 at 76ac6ca. Hosted run 49456827729 passed. Second independent review assigned for permutation independence and the numeric work limit.

- in_review — APPROVE. Hosted run 49456827729 passed. Checked three goldens, 256 permutations, 256 additional exact sums and both numeric limits. No overlap with subsequent milestone edits.

- done — PR #159 squash-merged at 47bbc37. Checked three goldens, 256 permutations, 256 additional exact sums and both numeric limits. No overlap with subsequent milestone edits.
