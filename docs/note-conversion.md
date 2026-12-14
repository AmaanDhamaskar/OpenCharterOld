# Convertible note calculations

The internal `convertNote` function in `packages/equity/src/note-conversion.ts` calculates one note's
conversion for a simulation. Its input is an explicit set of confirmed terms. The simulation layer
validates any OCF data before building the terms, resolves the pricing and contractual cap
capitalizations, and selects the conversion rule before composing the round and note calculations.

Use plain data objects for the conversion terms and their nested fields. The calculator rejects
unsupported fields at every level, including additional properties on the capitalization date list.
Supply `variant` only with `30_360` and `capitalizationDates` only with `COMPOUNDING`.

## Interest

Supply a positive principal and a nonnegative annual rate as exact decimal strings. For example,
`0.08` represents 8% per year. The accrual start and conversion date are civil Gregorian dates in
`YYYY-MM-DD` form, with years from 0001 through 9999. Elapsed days are zero when the two dates are
equal. Conversion must occur on or after the accrual start.

| Day count | Year fraction |
| --- | --- |
| `ACTUAL_365` | The calendar day difference divided by 365, including across leap years. |
| `ACTUAL_360` | The calendar day difference divided by 360. |
| `30_360` with `30E/360` | Clamp both day-of-month values to 30. Divide the resulting difference, using 30-day months and 360-day years, by 360. |
| `30_360` with `30/360 Bond Basis` | Clamp the start day to 30. Clamp the end day to 30 when the adjusted start day is 30. Divide the resulting difference, using 30-day months and 360-day years, by 360. |

Both 30/360 variants use February's calendar day with the same rules as any other month. The OCF
v1.2.1 day-count code `30_360` needs a separate, confirmed variant.

`SIMPLE` multiplies principal by the annual rate and elapsed year fraction. `COMPOUNDING` requires
an explicit list of up to 120 capitalization dates strictly increasing between the start and
conversion dates. Interest accrues on the current balance for each period and joins the balance
at each listed date. The final period runs from the most recent capitalization date, or from the
start if the list is empty, through conversion. The calculation uses one fixed rate. Other terms
such as variable rate schedules, prior payments, continuous compounding and interest rounding at
capitalization require separate support.

## Conversion and residuals

Choose `convert` to add accrued interest to the conversion basis or `exclude` to return it in
`unconvertedInterest`. Supply the positive financing price per share. For a cap, supply the
positive valuation and confirmed positive whole-share capitalization as a `bigint`. The cap price
is valuation divided by capitalization. The discounted price is financing price multiplied by
one minus the supplied discount rate, which must be at least zero and less than one. Use `null`
for an absent cap or discount. All amounts use the same three-letter uppercase currency code.

For direct input, supply `roundPrice.amount` as a checked decimal string. Trusted simulation code
can instead pass the exact `price` returned by `priceRound` as `roundPrice.amount`, alongside the
explicit `roundPrice.currency` used to price the round. Keep that currency the same as the note
principal and any cap valuation. The calculator validates the round price's type, sign and currency
even when it selects a different price. Passing the `ExactValue` directly preserves recurring ratios
through price comparisons and share calculation. Keep principal, cap valuation, interest rate and
discount rate as checked decimal strings.

Choose `round`, `cap` or `discount` to apply that price, or `lowest` to choose the minimum among
the prices available. A tie under `lowest` reports every matching source in round, cap, discount
order. Calculate exact share entitlement by dividing the conversion basis by the selected price.
The caller specifies a [T02 rounding mode](../packages/equity/README.md#rounding-modes) for the whole
shares. The signed share residual is exact entitlement minus whole shares, in shares. The signed
money residual is conversion basis minus whole shares multiplied by price, in the input currency.
Upward rounding can produce negative residuals. Interest, basis, price and residuals remain exact
ratios, subject to the [T02 arithmetic limits](../packages/equity/README.md#decimal-grammar-and-limits).

The module uses the existing AGPL-3.0-or-later equity package, its T02 arithmetic and the pinned
[workspace toolchain](decisions/0015-equity-arithmetic.md#toolchain-and-licence). The price type
extension is internal to the note module and requires zero new dependencies or settings.
