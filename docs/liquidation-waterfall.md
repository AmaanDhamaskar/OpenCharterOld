# Liquidation waterfall

`waterfall` in `packages/equity/src/liquidation-waterfall.ts` calculates one exit from class-level
scenario assumptions. The caller supplies distributable proceeds after any debt, expenses and other
amounts outside the equity waterfall. Use one currency throughout. Supply issued and outstanding
whole shares for each class, a unique class ID and, for preferred, a per-share issue price and
explicit preference multiple, seniority, participation terms and conversion election.

The scenario sets `conversionAllowed` according to the applicable terms and `election` to `retain`
or `convert` for every preferred class. When a class participates or has conversion rights, supply
its aggregate `commonEquivalentShares` as a whole-share count. This records its relative weight in
the residual pool. Conversion applies to the whole class and ends its preference and participation
cap. Compare separate scenarios to evaluate conversion breakpoints, holding the other elections
fixed if desired. The calculator supports a single issue price per class and a single common residual
pool. Mixed issue prices within a class are unsupported. Partial elections, automatic election
optimization, holder-level allocation, fractional share rights, dividends and other liquidation
terms require separate handling by the caller.

## Issue prices from financing

Use `waterfall` with decimal `preferred.issuePrice` records. Trusted engine callers can use
`waterfallWithFinancingPrices` and supply a list of `{ classId, currency, amount }` records. Pass
an `ExactValue` directly from `priceRound().price`, `financeWithSafes().financing.price`, or a SAFE
conversion's `price`. Match each price to its preferred class using the financing result's
class ID and supply the currency explicitly. Confirm that all outstanding shares in that class
use the same issue price. A class with an exact financing price omits its decimal issue price.
Other preferred classes still supply a decimal price.

The list accepts at most 256 entries and rejects unknown classes, common classes, duplicate
entries and duplicate price sources. Each price must be a genuine positive `ExactValue` with
each reduced component below `10^256` and must use the proceeds currency. Validation also
applies when the class elects conversion. The calculator uses the same exact issue price for the
preference and the cumulative participation cap. External price inputs remain bounded decimal
strings. Displayed prices are for presentation.

## Allocation and trace

1. A class retaining preferred receives a claim equal to outstanding shares × issue price ×
   preference multiple. Higher numerical OCF seniority is paid first. Within an equal seniority
   tier, a shortfall is allocated in proportion to each class's full claim. The tier trace shows
   the class IDs, total claim, payment and remaining proceeds.
2. Common, converted preferred and retained participating preferred split residual proceeds in
   proportion to their eligible shares. A retained participating class's cumulative cap is
   outstanding shares × issue price × cap multiple. Subtract its preference payout to find the
   amount it can still receive. A cap equal to the preference can leave zero residual capacity.
   When preferences use all proceeds, the residual payout is zero and there are no participation
   bands.
3. The participation trace shows each band of distributable proceeds as an increase in the
   cumulative amount per eligible share. It gives the active share count, proceeds allocated and
   class IDs that reach their caps at the band's end. After a cap, later bands split proceeds among
   the remaining shares. If no shares remain eligible, the excess is `unallocated`.
4. Each class shows the contractual preference claim and participation cap, the elected treatment,
   share weight, exact preference and residual payouts, exact total and integer `payoutUnits`. The
   caller selects `payoutScale`, from 0 through 64. Each total is floored once to units of
   `10^-payoutScale`. The aggregate discarded fraction is `roundingResidual`. Together,
   `unallocated` and `roundingResidual` equal `unspentProceeds`. Classes are ordered by ID using
   code-unit order, including within ties in the tier and participation traces.

The internal contract accepts at most 256 classes, whole share counts below `10^64`, and decimals
with at most 64 digits under the exact arithmetic grammar. It rejects negative terms, duplicate or
malformed IDs, mixed currencies, unsupported elections and inconsistent share or cap terms. A
currency code is a three-letter uppercase label. The calculator reads the class array by index up
to its captured length and validates the field values it captures for the calculation. The
application boundary is responsible for validating OCF and resolving the scenario's contractual
terms before calling the calculator.
Sorting and a single sweep of cap thresholds bound the engine to O(n log n) work and O(n) space at
these fixed limits. Exact calculations use the existing `ExactValue` primitives.

The golden cases document their hand calculations and cover conversion breakpoints, pari passu
shortfalls, senior tiers, coincident caps, excess proceeds and rounding. Financing-price cases also
cover recurring cash and SAFE prices that would change the payout units if rounded early. The
TypeScript module is internal to `@opencharter/equity` and performs no I/O or ledger writes. It uses
the existing AGPL-3.0-or-later package and adds no dependencies or configuration.
