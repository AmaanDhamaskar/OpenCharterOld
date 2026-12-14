# M2-T65 Evaluate OCF v2 vesting statements and event gates

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T65-vesting-statements |
| Base | milestone/M2 |
| Depends on | T02, T15 |
| Requirements | EQ-4, EQ-7, EQ-10, EQ-17 |
| Security-sensitive | yes |

## Goal

Resolve statement-based schedules separately from legacy condition graphs.

## Scope

New internal packages/equity v2 vesting statements module, its fixtures and tests and docs/vesting-statements.md. No package exports, v1 conditions, acceleration or app changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T15 snapshots, the grant commencement date, explicit statement order, scheduled and milestone statements, hybrid gates, calendar policies and independent cliff periods. Preserve exact quantities and residuals under documented allocation rules. Return dated tranches, source IDs and pending portions to T18. Never assume a milestone or substitute the issuance date for a contingent start. Reject unsupported or excessive expansion explicitly.
- [ ] Hand-check independent starts sharing a template, unordered statements, cliffs, monthly end dates, leap years, event gates and unresolved milestones, malformed percentages, placeholder dates, and conservation across the final tranche. Document the internal contract for T18.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Rewritten scope after round 3

I reviewed the diff through 39169bf after two fixes. The per-statement checks leave a gap when individually possible segments are incompatible. Validate the whole contingent chain against a common possible start, applying the same calendar and cliff rules as the dated path. Include adjusted first and last dates and document a bounded work policy that fails closed. Add the two round 3 counterexamples and nearby feasible cases. Preserve all previous acceptance criteria.

## Log

- todo — Wait for T02, T15.

- in_progress — Executor assigned v2 vesting statements. Resolve event gates and calendar-based tranches per security using the T15 snapshot. No v1, public API or application changes.

- in_review — PR #132 at dbc803b. Fresh independent review assigned.

- changes_requested — Round 1 verified all 103 shares. Correct zero-length calendar rules and reject impossible cliffs on contingent starts.

- changes_requested — Fix 1 assigned. Apply or explicitly reject zero-period calendar policies. Validate cliff feasibility before returning pending amounts and clarify statement chaining.

- in_review — PR #132 at e611b69. Zero-period policies, cliff feasibility and statement ordering covered. Independent second review assigned.

- changes_requested — Round 2 verified zero-period dates and chaining. The remaining blockers concern unknown starts with impossible mixed-unit cliffs or cumulative durations.

- changes_requested — Fix 2 assigned. Check calendar duration bounds across units and the cumulative chain before returning any pending shares.

- in_review — PR #132 at 13e0835. Fix 2 checks mixed calendar durations and the cumulative chain. Third independent review assigned.

- changes_requested — Round 3 requires a shared feasible commencement across the full pending chain, including adjusted dates.

- changes_requested — Rewritten scope assigned. Establish a common feasible chain within the supported calendar and retain pending portions only for feasible schedules.

- in_review — PR #132 at e4d3c80. Rewritten scope submitted for independent review. Shared calendar and cliff checks now cover the complete pending chain.

- in_review — APPROVE. Hosted run 49323367237 passed. Independent Gregorian cycle and native Node 24 checks passed for both OCF issuance aliases. Six tranches reconcile exactly to 103 shares.

- done — PR #132 squash-merged. Statement schedules approved in round 4. Contingent chains require a common possible start. T18 handles vesting adjustments.
