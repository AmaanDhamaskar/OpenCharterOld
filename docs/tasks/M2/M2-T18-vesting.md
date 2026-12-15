# M2-T18 Replay vesting dates, cliffs and acceleration

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T18-vesting |
| Base | milestone/M2 |
| Depends on | T02, T15, T64, T65 |
| Requirements | EQ-4, EQ-7, EQ-10, EQ-17 |
| Security-sensitive | yes |

## Goal

Calculate vested and unvested portions of a grant on a chosen civil date.

## Scope

Internal packages/equity vesting module and associated tests and golden cases plus docs/equity-vesting.md. No barrel or app edits.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use approved OCF vesting terms, start dates, scheduled vesting, cliffs, events and acceleration. Handle calendar month ends, leap days, partial quantities and deterministic last-tranche residuals under explicit rounding. Tie every adjustment to the correct security and avoid inventing milestone achievements. Reject unsupported or circular terms.
- [ ] Cover boundaries before, on and after cliffs, completion, multiple accelerations, invalid over-vesting and terminated grants. Hand-check traces and exact amount conservation.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T02, T15.

- todo — Compose T64 condition graphs and T65 statements. Reconcile materialized dates, apply accelerations, termination and cutoffs, and expose the combined vesting calculation.

- in_progress — Executor assigned T64 and T65 composition, materialized dates, termination and acceleration per security and cutoff. T75 owns award consumption, exercise eligibility and resulting stock restrictions.

- in_progress — T18 may expose the existing validated asOf date on the internal T15 snapshot in ocf/reference-index.ts. Use one exact cutoff for the schedule and evidence, including dates with no transactions. T75 handles later use of the result.

- in_review — PR #145 at a8c1570. Fresh independent review assigned.

- changes_requested — Review 1 found historical donor reassignment, holder-wide termination and impossible pending dates.

- changes_requested — Fix 1 assigned. Preserve dated acceleration donors, require security-specific termination authority and enforce known schedule dates. T18 may expose internal T65 date bounds if needed, with tests. No public API change.

- in_review — PR #145 at 701be62. Second independent review assigned for historical accelerations, security-specific termination and calendar bounds on pending statements.

- changes_requested — Review 2 verified all prior examples and found impossible shared event dates and evidence after termination.

- changes_requested — Fix 2 assigned. Check feasibility of pending materialized rows under shared event and calendar constraints. Bound the work and explicitly reject unsupported combinations. Freeze effective evidence at termination while denying subsequent accelerations.

- in_review — PR #145 at 7de0f3f. Third independent review assigned for shared firing date feasibility, effective evidence at termination and complete vesting replay.

- in_review — APPROVE. Hosted run 49347531581 passed. 1,584 independent schedule comparisons, 1,372 pending materialization cases and all eight Lumen balances matched.

- done — PR #145 squash-merged. Approved in round 3. Verified 50,000 accelerated from 300,000, leaving 250,000 at the original cliff. T75 reconciles consumption.
