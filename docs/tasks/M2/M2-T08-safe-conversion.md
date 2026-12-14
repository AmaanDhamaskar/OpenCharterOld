# M2-T08 Convert pre-money and post-money SAFEs

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T08-safe-conversion |
| Base | milestone/M2 |
| Depends on | T02, T03 |
| Requirements | EQ-12, EQ-13, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Implement deterministic SAFE conversions and execute the independent published examples.

## Scope

Internal packages/equity SAFE engine module, matching tests and additional golden fixtures, docs/safe-conversion.md. Do not edit T03 expectations, barrel, manifest or other engine modules.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Implement valuation cap, discount and explicit most-favored-nation election using exact terms supplied by the user. Support pre-money and post-money capitalization, a round price that beats the cap, interacting SAFEs and defined pool treatment. Do not guess a contract term. Validate bounds, infeasible ownership and inconsistent definitions. Report price, reason, shares and rounding residual by instrument.
- [ ] Compare against T03 without deriving expected outputs from implementation. Add hand-verified tests for discount, cap, simultaneous and distinct cap bases, round-price branch, MFN, ties, inexact shares and invalid input. Preserve immutable inputs and deterministic results. Document scope and assumptions.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T02, T03.

- in_progress — Executor assigned the internal pre-money and post-money SAFE calculator. Use both verified T03 examples without editing expectations. T50 composes this with T07 cash allocation.

- in_review — PR #108 at eaea2d4. Fresh independent review assigned.

- changes_requested — PR #108 round 1 reproduced both T03 examples but found changing properties and silently ignored selective cap terms.

- changes_requested — Fix 1 assigned. Use a stable bounded input snapshot, reject unsupported original and adopted terms, test the convergence limit.

- in_review — PR #108 at 33a4f27. Fix 1 checks original and adopted terms, captures each input and tests the feasible 128-step limit. Independent second review assigned.

- changes_requested — Round 2 matched both published cases and the first fixes. Selective financing capitalization is still silently ignored at round level. Fix 2 queued for next executor.

- changes_requested — Fix 2 assigned. Reject unsupported keys throughout the round, scenario and instrument definitions. Cover selective financing and reject sparse or inherited entries.

- in_review — PR #108 at 356aa9e. Fix 2 rejects unsupported capitalization fields and sparse or inherited entries. Reordered results compare exact ratios. Independent third review assigned.

- in_review — APPROVE. Hosted run 49273826116 passed. Both published cases and 800 independent synthetic cases verified. Explicit 128-step limit tested.

- done — PR #108 squash-merged. Exact pre-money and post-money SAFE conversions, MFN and discount elections. T50 links pricing and participation.
