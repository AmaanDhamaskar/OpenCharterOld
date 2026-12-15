# M2-T93 Reconcile scenario ownership snapshots and differences

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T93-scenario-ownership |
| Base | milestone/M2 |
| Depends on | T02, T03, T50 |
| Requirements | EQ-12, EQ-13, EQ-15, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Give T40 and T44 a deterministic calculation of ownership and changes by stakeholder and class at each scenario stage.

## Scope

Internal packages/equity scenario ownership calculations, tests, synthetic goldens and docs/scenario-ownership.md only. No public exports, storage, UI, changes to existing calculators or new ledger representation. Use confirmed whole-share scenario quantities in one unit. T40 verifies the baseline and applies the financing terms.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Take explicit holder and class balances for one scenario with an independently supplied total. Apply the holderDeltas, classDeltas and closingFullyDilutedShares shape from T50. Verify both axes and the total at each stage, including the separate available pool bucket. Reject inconsistent inputs, duplicates, unsupported quantities and excessive work. Never invent an allocation for an unknown baseline or silently dilute for an unissued residual.
- [ ] Compute exact before and after ownership, signed share and percentage point changes and deterministic display strings. Align by stable identifier, including new rows and absent rows when comparing two completed scenarios. Preserve the distinction between zero and undefined percentages. Bound sizes and precision and document rounding.
- [ ] Reconcile both T03 published cases through T50, including participation, pool change, per-axis totals and unallocated residuals. Independently derive expected differences. Include empty and large balances, identical display names, reordering and immutability.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate ownership reconciliation from T40 instrument composition and T44 storage.

- in_progress — Executor assigned deterministic ownership comparison, conservation checks and T50 integration using T03 examples. No public exports or persistence.

- in_progress — PR #166 opened. Formatting checks require changes in the new scenario files.

- in_review — PR #166 at 2615ad2. Hosted run 49460962412 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49460962412 passed. Both published scenarios and the unallocated residual case reconciled. T40 and T44 use the internal ownership calculator.

- done — PR #166 squash-merged at 7734bae. Both published scenarios and the unallocated residual case reconciled. T40 and T44 use the internal ownership calculator.
