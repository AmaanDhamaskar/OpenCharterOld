# M2-T100 Reconcile pool targets with actual priced allocations

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T100-pool-financing |
| Base | milestone/M2 |
| Depends on | T07, T10, T93 |
| Requirements | EQ-12, EQ-13, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Let T40 price a round from an explicit pool increase or target, allocate shares to real scenario buyers and verify the resulting ownership denominator.

## Scope

Internal packages/equity pool financing module, focused goldens and tests, docs/pool-financing.md. Compose T07, T10 and T93 without editing existing calculators or public exports. No I/O, saved state, UI or ledger writes.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Use a confirmed T93 opening snapshot, one currency, exact round inputs and an explicit pre-money or post-money pool timing. Support fixed increases and target fractions, both round valuation bases, buyer checks, a remainder buyer and supported pro rata participation. Derive ownership from confirmed balances. Keep granted rights distinct from the available reserve. Return price, allocation, assumptions, unplaced cash and a reconciled closing T93 snapshot.
- [ ] For a percentage target, respect T10's minimality boundary. Verify that T07 actually placed the assumed whole shares. Explicitly reject combinations where the basis does not hold, including any unsupported extra participation or unallocated target-round capacity. Fixed increases can leave visible residuals. No inferred terms or conversions. Leave SAFE and note composition to T40.
- [ ] Independently check T10 pre- and post-money examples and a multi-buyer case where separate floors differ from the aggregate. Cover unissued capacity, invalid and impossible inputs, deterministic permutations, exact conservation and immutable inputs. Keep input sizes and work bounded.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T10 assumes an aggregate purchaser. T07 allocates buyers separately. Check the resulting dilution against actual placement.

- in_progress — Assigned pool and priced allocation reconciliation with T93 ownership checks. No public API edits.

- in_review — PR #174 at 40ea44d. Hosted run 49473665140 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49473665140 passed. Verified minimum top-ups of 250 and 235, buyer rounding, remainder allocation, exact closing totals and no ledger mutation.

- done — PR #174 squash-merged at 9633b1c. Verified minimum top-ups of 250 and 235, buyer rounding, remainder allocation, exact closing totals and no ledger mutation.
