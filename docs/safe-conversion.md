# SAFE conversion

The internal `convertSafes` function in `packages/equity/src/safe-conversion.ts` prices
SAFE conversions for a single financing using T02 exact arithmetic. All purchase amounts
and valuations use the same currency and are supplied as decimal strings. A confirmed
capitalization supplies the positive whole fully diluted shares immediately before adding
SAFE conversions and any new pool shares. Count granted, promised and available options
once each when they belong to that base. A financing can specify zero SAFEs.

## Confirmed calculation inputs

- The new-money price is the pre-money valuation divided by the financed share basis.
  This basis includes the existing fully diluted shares and the specified fixed pool
  increase. The caller explicitly selects whether to include all SAFE conversions.
- Each cap supplies its valuation, its pre-money or post-money basis, and the portion
  of the fixed pool increase included in its capitalization. A pre-money cap excludes
  all SAFE conversions. A post-money cap includes all conversions in this calculation,
  including shares issued for the instrument itself. Use zero for an excluded increase
  or a confirmed count up to the full increase for an included portion.
- A discount, when present, is a fractional rate strictly between zero and one. The
  financing candidate is the round price multiplied by one minus the discount. With
  no discount the round price itself is the financing candidate. The lower price wins.
  The caller supplies the tie choice between cap and financing.
- A SAFE supplies both the cap and discount fields, with `null` for an absent term.
  Use `mfn: null` for an instrument without MFN. An MFN election explicitly declines
  or adopts a complete confirmed term set. Adoption replaces the original terms as a
  unit. The caller confirms the election and the terms available under it.
- Supply the scenario, its round and each instrument as plain records with the stated
  fields. The same requirement applies to original terms, adopted terms, cap definitions
  and elections. The calculator rejects additional fields, including lists that select
  which converters to include in a financing or cap basis. Each instrument must be an
  own array entry. Pool targeting, conversion of notes and legal interpretation belong
  to other calculations or caller review.

## Exact solution and whole-share issuance

Each candidate gives an entitlement equal to a fixed amount plus a nonnegative
multiple of total SAFE conversion shares. Taking the lower price gives the larger
of the two entitlements. The sum of the largest slopes must be below one for a
finite solution. Starting at zero, the calculator solves the linear equation for
the currently winning candidates. The next total is at or below the exact solution.
Each instrument's candidates can cross at most once as the total increases.

For `exact` rounding, every entitlement must be integral at the solution. For
`floor` rounding, the calculator starts with each exact entitlement floored to a
whole share. It recomputes the quotes and floors at the resulting total and repeats
if that total falls. This finds the greatest whole-share total that agrees with all
floored grants. The final quotes determine the reasons and unissued fractions. The
scenario applies no additional shares or cash payment for a dropped fraction.

The result provides the fractional and whole conversion capitalization before the
pool increase, the whole financing price denominator, and the exact round price.
It provides each instrument's chosen price and reason, effective cap price if
present, MFN decision, whole shares and unissued fraction, in identifier order.
Identifiers are unique nonblank strings of up to 128 code units. The engine accepts
at most 64 instruments and uses the validated values captured at entry for all
pricing and issuance. The 128-step whole-share iteration limit can reject a
feasible scenario near the ownership bound. The engine also inherits the T02
decimal and exact-component limits. Infeasible terms and calculations beyond
these bounds raise errors.

The [published Series A and Series Seed fixtures](equity-safe-examples.md) use
post-money caps, exclude the new pool shares from both cap bases and include the
conversions and fixed increase in round pricing. The existing fixtures supply the
conversion expectations independently. The synthetic fixtures also cover two distinct
cap bases and a drop in grants after re-quoting with whole shares.

The calculation is pure and runs without models, I/O or ledger writes. This adds
an internal TypeScript API under the existing AGPL-3.0-or-later package licence.
Configuration, dependencies, versions and public package exports are unchanged.
