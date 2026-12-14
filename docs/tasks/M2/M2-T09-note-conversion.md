# M2-T09 Accrue and convert convertible notes

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T09-note-conversion |
| Base | milestone/M2 |
| Depends on | T02 |
| Requirements | EQ-3, EQ-12, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Return interest, conversion basis, conversion price, and shares per note.

## Scope

Internal packages/equity note module, tests and new golden cases only. Document supported terms in docs/note-conversion.md. No barrel, manifests or other engine edits.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use exact decimal principal and rate, explicit dates, day-count and accrual method, accrued interest treatment, cap and discount inputs when applicable, price choice and explicit rounding. Use civil date arithmetic without reading the system clock. Reject unsupported terms, impossible dates, negatives and currency mixtures.
- [ ] Test hand-computed interest and share outcomes, zero and partial periods, leap year boundaries, conversions with and without accrued interest, rounding and invalid contracts. Return residual amounts with units and preserve input values.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T02.

- in_progress — Executor assigned the internal convertible note calculation module with exact interest and explicit day counts. No shared API or other engine edits.

- in_review — PR #103 at 03678be. Fresh independent review assigned.

- changes_requested — PR #103 round 1 identified ignored contractual terms and a missing Bond Basis end-day check. All six examples independently reproduced.

- changes_requested — Fix 1 assigned on PR #103. Reject unsupported or inapplicable terms throughout the input, test the denials and the Bond Basis January boundary.

- in_review — PR #103 at da443ee. Fix 1 enforces the supported terms and Bond Basis boundary. Independent second review assigned.

- in_review — APPROVE. Hosted run 49264997015 passed. Six golden fixtures and the Bond Basis boundary reproduced. Unsupported terms denied. 2,462 tests passed.

- done — PR #103 squash-merged. Exact note accrual and conversion with explicit terms. T49 extends pricing to recurring ratios.
