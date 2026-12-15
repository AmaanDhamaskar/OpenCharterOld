# M2-T74 Reconcile warrant exercises and outstanding rights

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T74-warrant-replay |
| Base | milestone/M2 |
| Depends on | T02, T15, T16 |
| Requirements | EQ-3, EQ-4, EQ-9, EQ-11, EQ-17 |
| Security-sensitive | yes |

## Goal

Track warrants through the same as-of snapshot as stock without treating estimated or absent quantities as exact entitlements.

## Scope

Internal packages/equity warrant replay module, its fixtures, tests and docs/warrant-replay.md. Keep package exports, compensation, stock, principal and vesting modules unchanged.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Replay issuances, acceptance, transfers, cancellation, expiration and exercise against T15. Retain the original and current terms, holder, target class when known, trigger and linked issuance IDs. Preserve unsettled and unknown amounts explicitly or reject unsupported operations. Reconcile exercise with T16 resulting stock once, ruling out reuse, wrong quantities and unexplained changes to rights.
- [ ] Verify independent exact goldens for outstanding and exercised warrants, including partial operations where supported, missing or estimated quantity, inclusive cutoff, expiration, wrong dates and inconsistent triggers or results. Document limits and how T20 uses the result.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Rewritten scope after round 3

I reviewed the complete implementation and tests through 3c19f09. The class set only excludes elapsed elections. Movement validation also forbids later settlements after the first automatic date. Those rules give inconsistent answers for the same five-share warrant. This affects the cap table. Keep the verified replay and replace the outstanding class selection rule with the following requirement before merging.

- [ ] Include a trigger in potential dilution only if its possible exercise dates intersect the remaining lifetime through the earliest automatic exercise or expiration, including that day. Apply this to dated elections and automatic triggers, and keep eligible undated alternatives. Use the same timing rules as movement validation, preserve the recorded terms and retain uncertainty when there is more than one feasible outcome.
- [ ] Check all combinations immediately before, on and after the limiting day, tied and later automatic dates, successor rights, permutations, and unknown targets. Compare the possible classes against independently enumerated days in short histories. Keep all earlier regressions and seek independent approval of the full diff.

## Log

- todo — Wait for T02, T15, T16.

- in_progress — Executor assigned warrant replay. Preserve explicit uncertainty, use T15 and T16 and keep the internal result separate for T20.

- in_review — PR #141 at 16a3242. Fresh independent review assigned.

- changes_requested — Round 1 verified 48 histories over six cutoffs. Correct impossible windows, unresolved automatic settlement and cutoff matching.

- changes_requested — Fix 1 assigned. Also allow the internal class-history.ts result to expose its original asOf date for exact comparison. Keep the package surface unchanged and preserve stock behavior.

- in_review — PR #141 at 4493f8f. Second independent review assigned for trigger dates, automatic settlement and stock cutoff binding.

- changes_requested — Review 2 verified the prior fixes and found a stale class alternative after a warrant election elapsed.

- changes_requested — Fix 2 assigned. Exclude elapsed targets when resolving the remaining class, keep recorded terms and test both days.

- in_review — PR #141 at ed41eea. Third independent review assigned after the second fix. Orchestrator checked the whole diff including the inclusive election boundary. Future alternatives remain possible.

- changes_requested — After two fixes the orchestrator read the complete diff through 3c19f09 and confirmed a possible class allocation error. Scope rewritten. No merge pending approval.

- changes_requested — Rewritten implementation assigned. Verify the full remaining exercise interval and all trigger orderings, including equal dates and successor rights.

- in_review — PR #141 at 038e170. Fourth independent review assigned for the rewritten exercise window scope and complete warrant replay.

- in_review — APPROVE. Hosted run 49346508694 passed. 49,980 cutoff and trigger comparisons, 180 successor and 1,800 settlement checks. Seven independent golden cutoffs passed.

- done — PR #141 squash-merged. Rewritten exercise windows and stock reconciliation approved in round 4. Seven outstanding rights through expiration in the exact golden.
