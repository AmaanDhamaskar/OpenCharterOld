# M2-T97 Preserve exact financing prices in liquidation preferences

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T97-waterfall-issue-prices |
| Base | milestone/M2 |
| Depends on | T07, T11, T50 |
| Requirements | EQ-12, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Pass recurring prices calculated by the financing engine through the exit waterfall without rounding a preference or participation cap to a displayed decimal.

## Scope

Internal packages/equity liquidation-waterfall module, focused tests and new golden examples, docs/liquidation-waterfall.md. Leave T07, T50, published cases, package exports and user input boundaries unchanged.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Retain the existing decimal input contract. Add a trusted internal path for the exact per-class issue price from T07 or T50 with explicit currency. Validate its identity, sign, size and currency even for converted classes. Reject unknown and conflicting price inputs. Keep external inputs as checked decimal strings. Preserve existing limits, exact preference and participation calculations, fixed failures and order independence. Document unsupported mixed issue prices within one class.
- [ ] Show hand-checked cases using real financing output with a recurring price where early rounding would change payout units. Verify preferred and common outcomes, participation caps, tier shortfalls, residuals and conservation. Cover invalid amounts and currency, excessive precision or work, unchanged caller data and all prior T11 goldens.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T11 takes decimal issue prices. T07 can produce recurring prices that cannot be represented as finite decimals.

- in_progress — Assigned T07 and T50 price integration with T11. Keep direct inputs decimal and trusted internal ratios exact.

- in_review — PR #171 at e7b90c5. Hosted run 49465866096 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49465866096 passed. Included exact round and SAFE issue prices. Four new cases and all fifteen T11 cases passed.

- done — PR #171 squash-merged at e925bd2. Included exact round and SAFE issue prices. Four new cases and all fifteen T11 cases passed.
