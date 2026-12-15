# M2-T62 Resolve dated authorization and stock conversion terms

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T62-class-history |
| Base | milestone/M2 |
| Depends on | T02, T15 |
| Requirements | EQ-1, EQ-3, EQ-4, EQ-8, EQ-9, EQ-17 |
| Security-sensitive | yes |

## Goal

Give T16, T20 and T21 a common source of issuer and stock class terms at a transaction or civil cutoff.

## Scope

New internal packages/equity class history module, its tests and docs/class-history.md. No public barrel or quantity replay. T16 owns the application of stock splits to actual positions.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T15 order. Preserve issuer and class initial limits, dated replacements, unknown and unlimited cases, explicit conversion rights and ratio adjustments with effective IDs. Expose exact conversion and split ratios, direction and supported rounding to consumers. A split never silently rewrites authorized limits. Do not invent a rate for ambiguous conversions.
- [ ] Hand-check same-day changes, absent and unlimited authorization, forward and reverse ratios, non-unit denominators, invalid factors, missing or ambiguous targets and as-of lookups before and after adjustments. Bound amplification and preserve original data.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T02, T15.

- in_progress — Executor assigned dated issuer and class terms. Resolve limits and exact conversion or split ratios under the T15 snapshot. T16 applies them to quantities. No package exports.

- in_review — PR #130 at aa060ab. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49304390445 passed. 19 focused tests and 35 independent permutations of 60 transactions passed.

- done — PR #130 squash-merged. Exact class history verified at transaction and civil cutoffs. Unbound or ambiguous rights supply no rate.
