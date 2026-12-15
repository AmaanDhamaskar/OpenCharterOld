# M2-T20 Assemble point-in-time cap tables by class and stakeholder

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T20-cap-table |
| Base | milestone/M2 |
| Depends on | T16, T17, T18, T19, T62, T74, T75, T85, T87, T89, T103 |
| Requirements | EQ-1, EQ-3, EQ-4, EQ-6, EQ-7, EQ-9, EQ-11, EQ-17, REC-1 |
| Security-sensitive | yes |

## Goal

Expose buildCapTable over approved OCF data with a date and documented dilution policy.

## Scope

packages/equity cap table composition and exports, tests and docs/cap-table.md only. Own the package public API for this task.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Compose validated histories into holder and class rows for issued, outstanding, as-converted and fully diluted views. Show pool balances, authorized shares per class, vested and unvested grants, unpriced instruments and completed financing details with source IDs. Preserve unknown and unlimited values explicitly. No simulation writes or unpriced assumptions.
- [ ] Verify every total from both directions including denominators, civil cutoff and cross-class normalization. Reconcile against independent hand-derived expected values. Exercise empty, invalid and incomplete histories and deterministic ordering. Return exact display values and document how UI consumers avoid arithmetic.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T16, T17, T18, T19.

- todo — Reuse T62 history for authorized and as-converted views, and T17 for both monetary and share instruments.

- todo — Combine T74 warrant positions with T17 awards. Retain explicit uncertainty and never duplicate exercised stock or converted principal.

- todo — Use T75 for remaining vested balances, pending releases and early-exercise restrictions. Include T74 warrant quantities and provenance.

- todo — Compose T85 financing rows and T87 conversion basis with the existing histories. Bound total vesting replay work across the ledger. Reconcile denominators for each view.

- todo — Reconcile current and original stock restrictions with T89. Show unresolved allocations without altering T16 outstanding balances.

- todo — Use T103 for fully diluted positions and totals. Reuse its inputs and one checked replay. T20 owns the complete cap table API, issued, outstanding and as-converted views and all supporting evidence.

- in_progress — Assigned the public cap table API and composition over the reviewed T89 and T103 histories. Preserve all unknowns and dated evidence. Keep arithmetic in equity.

- in_review — PR #179 at b213f13. Hosted run 49482837571 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49482837571 passed. Lumen reconciles from both axes to 9,356,000 gross historical issues, 9,250,000 outstanding and 10,000,000 diluted equivalents. Verified mixed-class dated views.

- done — PR #179 squash-merged at 9c1a624. Lumen reconciles from both axes to 9,356,000 gross historical issues, 9,250,000 outstanding and 10,000,000 diluted equivalents. Verified mixed-class dated views.
