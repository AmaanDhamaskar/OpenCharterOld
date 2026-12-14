# M2-T63 Reconcile outstanding SAFE and note amounts

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T63-convertible-replay |
| Base | milestone/M2 |
| Depends on | T02, T15 |
| Requirements | EQ-3, EQ-4, EQ-9, EQ-11, EQ-17 |
| Security-sensitive | yes |

## Goal

Separate money-denominated convertible history from T17 share-denominated awards and warrants.

## Scope

New packages/equity internal convertible replay module, golden tests and docs/convertible-replay.md. No new export, simulation terms or share replay.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T15 dates, ownership and IDs. Track actual investment amounts and currencies, transfers, cancellations, conversions, residual balances and linked stock issuance IDs. Preserve recorded terms. Reject repeated consumption, inconsistent or created principal, invented pricing and ambiguous partial operations. Never treat a principal amount as a share count. Preserve unconverted obligations separately for display.
- [ ] Hand-reconcile before and after a SAFE and a note convert. Include partial history, failed transfers and conversions, mismatched balances and currencies, precision, same-day events, future cutoffs and no double counting of stock results.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T02, T15.

- in_progress — Executor assigned SAFE and note replay. Conserve principal by currency and link each converted security to its recorded share results. No pricing assumptions.

- in_review — PR #135 at 0526891. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49313660187 passed. Independent arithmetic confirmed SAFE residuals and 106,000 note shares. All 36 additional synthetic histories passed.

- done — PR #135 squash-merged. T17 can join result IDs to stock history while preserving outstanding principal separately for each currency.
