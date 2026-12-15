# M2-T75 Reconcile award movements with vesting and exercise windows

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T75-award-vesting-balances |
| Base | milestone/M2 |
| Depends on | T17, T18, T79 |
| Requirements | EQ-3, EQ-4, EQ-7, EQ-9, EQ-10, EQ-17 |
| Security-sensitive | yes |

## Goal

Give T20 the remaining vested and unvested rights on each award after dated operations. Preserve the effect of an early exercise on the resulting stock.

## Scope

New internal packages/equity award vesting reconciliation and associated tests, goldens and docs/award-vesting-balances.md. Consume the T17 stock and awards and T18 vesting contract. No public exports or UI changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Reconcile exercised and released amounts by date against the correct grant, prior consumption and termination evidence. Apply explicit exercise terms and documented cutoffs. Distinguish vesting from remaining exercisability and expiration. Carry the originating schedule for an early exercise into the restriction evidence on resulting stock. Keep pending settlements visible without double counting shares. Reject unsupported cases explicitly, including ambiguous allocations to successors.
- [ ] Verify exact conservation, repeated partial consumption, remaining and expired positions, both award aliases, exercise before and after a cliff, early exercise and repurchase restrictions, acceleration, explicit recorded termination and window boundaries. Confirm the fictional Lumen ledger and document the result expected by T20.
- [ ] Find the lowest supported scale consistent with dated evidence including pending templates. Bound and charge attempts through scale ten. Include the R3 fractional milestone case, true ambiguity at all scales, and guard exhaustion. Do not infer event dates or use later evidence.
- [ ] For templates with materialized evidence, find the lowest supported precision that satisfies the complete T18 schedule and its dated accelerations. Cover all rounding-dependent outcomes, including lack of donors and donor reconciliation. Preserve true errors and whole-share exercise rules. Test the R4 example and genuine excess against an independent bounded search. Do not change trusted evidence or extend work limits.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T17, T18.

- todo — Reconcile award successors using T79 effective classes. Retain source restrictions through early exercise.

- in_progress — Executor assigned T17 and T18 award reconciliation. Verify eligibility at each movement date, bound replay across the ledger and preserve early-exercise restrictions. T19 owns plan commitments and returns.

- in_review — PR #155 at ac5bcba. Fresh independent review assigned.

- changes_requested — Review 1 verified Lumen balances. Fractional rows, pre-cliff termination and aggregate legacy graph limits need correction.

- changes_requested — Fix 1 assigned. Preserve supported vesting scales and whole-share exercise limits, require a termination window only when relevant and bound all graph traversals. Preserve documented rounding for existing schedules.

- in_review — PR #155 at e3dd32a. Second independent review assigned for vesting precision, zero exercisable termination and aggregate work limits.

- changes_requested — Review 2 found fractional template and acceleration scales, transfer after termination expiry, and ancestry cost undercount in two more loops.

- changes_requested — Fix 2 assigned. Reconcile required precision with visible evidence without lookahead or unbounded retries. Respect expiry on transfers and allow cancellation. Include all graph visits and set loops in the work budget.

- changes_requested — Fix 2 reassigned on PR #155 at e3dd32a. Recover fractional precision, movement expiry and aggregate traversal checks from the published review.

- in_review — PR #155 at cd5e4dd. Hosted run 49456856452 passed. Third independent review assigned for fractional evidence, transfer expiry and graph budgets.

- in_review — R3 reviewer interrupted before verdict. A fresh reviewer takes over the vesting calculations at cd5e4dd, including the in-progress independent verification.

- changes_requested — Review 3. Orchestrator decision after reading the full diff — Rewrite the precision criterion for pending events. In cd5e4dd the loop only retries a direct mismatch. At scale one two fired portions round to zero. At scale two they sum to the recorded 0.10 and remove the apparent excess. Keep the PR open for this case.

- changes_requested — Revised precision task assigned at cd5e4dd. Preserve rejection of genuinely unsupported schedules and prior consumption rules.

- in_review — PR #155 at 90ec3ef. Hosted run 49459163529 passed. Fourth independent review assigned for the pending vesting evidence and bounded retries.

- changes_requested — Review 4. Orchestrator decision after reading the full diff — Apply the criterion to the whole dated calculation. In 90ec3ef a coarse template can account for the row as pending yet leave no dated acceleration donors. T18 can establish a valid 0.10 from two 0.05 donors at scale two. Keep the PR open for this correction.

- changes_requested — Revised full-schedule precision task assigned at 90ec3ef. Recheck all scale-sensitive T18 results under the same dated evidence.

- in_review — PR #155 at 076651a. Hosted run 49461413478 passed. Round 5 assigned to a fresh independent reviewer.

- in_review — APPROVE. Hosted run 49461413478 passed. Round 5 verified the dated 0.10 acceleration and 0.20 denial at bounded precision. Lumen vested and exercised amounts reconcile.

- done — PR #155 squash-merged at c1f6cb7. Round 5 verified the dated 0.10 acceleration and 0.20 denial at bounded precision. Lumen vested and exercised amounts reconcile.
