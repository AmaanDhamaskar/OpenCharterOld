# Option pool top-up

`calculatePoolTopUp` is an internal equity simulator function for one pool and one aggregate
investment budget. Supply the pre-money valuation and budget in the same currency, as exact
decimal strings. The target is a decimal fraction of the final fully diluted total. Use `"0.2"`
for 20%. Choose `"pre-money"` or `"post-money"` timing and pass `"floor"` for investor issuance.

## Share counts and timing

- **Reserved shares** are the sum of granted and available shares in the pool.
- **Granted shares** are outstanding unexercised grants expressed in share equivalents.
- **Available shares** are unused reserve and form the numerator of the target fraction.
- **Existing holder shares** cover the rest of the fully diluted base. Include exercised grants
  in this count when the resulting shares are outstanding, and count each share equivalent once.

If `H` is existing holder shares plus granted shares and `A` is the existing available reserve,
the starting fully diluted total is `B = H + A`. A top-up of `x` adds `x` to available and reserved
shares. The target is measured after both the financing and the top-up, as
`(A + x) / (B + x + issued)`.

| Timing | Pricing base | Issuance and dilution |
| --- | --- | --- |
| Pre-money | `B + x` | The increased reserve enters the pricing base and can increase the number of investor shares purchased with the budget. |
| Post-money | `B` | The priced issuance happens first. The added reserve then dilutes existing holdings, grants and the investor shares. |

Divide the valuation by the pricing base for the exact per-share price. Divide the budget by that
price and round down to whole investor shares. The cash invested is the number issued times the exact
price, and the budget remainder stays unspent. A budget below the price of one share produces zero
issuance and a fully unspent budget. The result includes exact price, entitlement, cash and ownership
fractions, plus the initial and final share counts.

## Smallest whole-share increase

When the existing pool meets the target after issuance at `x = 0`, the increase is zero. For
post-money timing, issuance is fixed. With target `t`, solve
`x >= (t * (B + issued) - A) / (1 - t)`, round up and use a minimum of zero.

For pre-money timing, write `Y = B + x` and `r = budget / valuation`. The condition is
`Y - H >= t * (Y + floor(r * Y))`. With `g = 1 - t * (1 + r)`, dropping the fractional
investor share can contribute an improvement strictly smaller than `t` in the inequality
`g * Y >= H`. A positive target with `g <= 0` is infeasible because `H` is at least one and
`t < 1`. Otherwise, any `Y <= (H - t) / g` fails and any `Y >= H / g` passes.

Within the intervening band, a larger top-up can miss a target that a smaller top-up met. Compare
`floor(r * Y)` with the maximum allowable issuance, `floor(((1 - t) * Y - H) / t)`.
Their difference, with allowable issuance first, is either zero or negative one in the band. Sum
these differences and add the number of candidates to count how many qualify in a prefix. Binary
search on this nondecreasing count finds the first qualifying candidate. The floor sums use
Euclidean reduction with work logarithmic in the divisors. The search uses at most 426 steps under
the share bound, including when rounding makes the band span many shares.

## Input limits and verification

Share counts are nonnegative `bigint` values of up to 128 decimal digits. The same bound applies
to the initial and final fully diluted totals. At least one existing holder or granted share is
required, and grants must fit within the reserve. The pre-money valuation is positive, the budget
may be zero, and the target is in `[0, 1)`. Monetary amounts and target fractions use the existing
[exact decimal limits](../packages/equity/README.md#decimal-grammar-and-limits). Invalid terms,
infeasible targets and unsupported totals throw errors with fixed messages.

The [golden cases](../packages/equity/test/golden/pool-top-up.json) contain fictional terms and
independent derivations. The unit tests check whole-share minimality, financing and ownership
conservation, runtime input denials and a bounded exhaustive comparison. The module performs pure
arithmetic in scenario state. A ledger posting requires the separate
[equity approval flow](decisions/0013-equity-boundaries.md#who-may-do-what).

The internal module uses the existing TypeScript 6.0.3 toolchain, native BigInt and exact arithmetic
under AGPL-3.0-or-later.
