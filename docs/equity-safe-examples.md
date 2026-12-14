# Published post-money SAFE examples

The two fixtures use separate financing scenarios from Y Combinator’s _Post-Money SAFE User Guide_,
Appendix II, Example 1. The linked 33-page edition includes the February 2023 version 1.2 entry
in Appendix III. Page ranges below refer to the PDF viewer. The inputs are mathematical facts
from the worked scenarios, with fictional participant labels. [YC startup documents][yc-documents]
· [YC Post-Money SAFE User Guide][yc-guide]

| Scenario | Source location | Fixture |
| --- | --- | --- |
| Series A, both SAFEs convert at their caps | Appendix II, Example 1, question 2, PDF pages 19–21 | [safe-published-series-a.json][series-a] |
| Series Seed, one SAFE converts at the round price | Appendix II, Example 1, question 5, PDF pages 22–24 | [safe-published-series-seed.json][series-seed] |

## Capitalization and rounding

Both cases start with 9,250,000 common shares, 300,000 granted options, 350,000 promised options
and 100,000 available options. The options are separate rows and counted once each. The initial
fully diluted total is 10,000,000. The two cap-only SAFEs are for $200,000 at a $4,000,000
post-money cap and $800,000 at an $8,000,000 post-money cap. The fixtures assume no other
converting securities or discount terms.

The conversion capitalization includes existing fully diluted shares and both converters.
The priced round's denominator adds the pool increase to the whole-share conversion
capitalization. Each scenario uses the guide's specified whole-share pool increase as the
financing input. The guide's 10% available pool target provides context for that input.
The SAFE gets the lower of its cap price and the priced round's price. At the cap price it
receives its own preferred class. At the round price it joins the new-money preferred class.

Solve the conversion equations with fractions, then floor each SAFE grant separately.
Recompute prices using the resulting whole-share capitalization and check that the winning
prices and floored grants still agree. Drop each unused SAFE fraction from the simulation.
For the financing, floor the total cash target and lead target in shares at the exact round
price. Allocate SAFE B its pre-financing fully diluted ownership fraction of the whole new
shares, rounded down. The residual whole shares go to the other new buyers. Paid amounts
equal whole purchased shares times the exact round price. The cash target less the amount
paid for the whole issuance is unaccepted cash. The fixtures assume no extra shares or
payment for dropped SAFE fractions, and keep prices and cash residuals exact.

In the fixtures, `source.reported` records selected published outputs. `expected` contains
the independent full-precision results. Prices and fractional quantities use numerator and
denominator strings. Ownership entries are intentionally unreduced, so each numerator is the
whole share or share-equivalent count and each denominator is the snapshot’s fully diluted
total. The option plan is a single group in the class view.

## Series A

The guide sets $15,000,000 pre-money, $5,000,000 new cash, a $4,000,000 lead target and
1,695,000 additional pool shares. Let `C` be the fully diluted conversion capitalization
before rounding. The cap entitlements are 5% and 10% of `C`, so
`C = 10,000,000 / 0.85 = 200,000,000 / 17`. The entitlements of
`10,000,000 / 17` and `20,000,000 / 17` produce 588,235 and 1,176,470 whole shares.

The whole conversion total is 11,764,705. With the pool increase, the financing denominator
is 13,459,705. The cap prices are approximately $0.34000003 and $0.68000005, both below
the exact round price of `3,000,000 / 2,691,941` dollars. At the whole-capitalization quotes
the SAFE entitlements exceed the issued shares by 1/4 and 1/2 share. The exact price yields
4,486,568 newly purchased shares and an unused 1/3 share, leaving
`1,000,000 / 2,691,941` dollars unaccepted. The guide divides by its displayed $1.1144
quote and reports 4,486,719 new shares. [Guide, PDF pp. 19–21][yc-a]

### Simulator exit case

Use the Series A fixture’s capitalization and the two SAFE terms above. Set the financing to
$15,000,000 pre-money plus $5,000,000 cash, add 1,695,000 available option shares before pricing,
set the lead cash target to $4,000,000, and enable SAFE B’s pro rata allocation. This results in
3,589,254 new shares for the lead, 448,656 for SAFE B and 448,658 for the other buyers. Check
17,946,273 fully diluted shares after financing, including 1,795,000 available option shares.
The exact post-closing percentages are in the fixture. Rounded to two places, the founders
hold 51.54%, SAFE A holds 3.28%, SAFE B holds 9.06%, the lead holds 20.00% and other new buyers
hold 2.50%. The three option rows represent 1.67% granted, 1.95% promised and 10.00% available.
The exit case uses the fixed pool increase and the exact scenario inputs in the fixture.
[Series A fixture][series-a]

## Series Seed

The guide sets $8,800,000 pre-money, $2,200,000 new cash, a $1,650,000 lead target and
1,573,000 additional pool shares. With SAFE A at its cap and SAFE B at the round price, the
unrounded equation is `C = 10,000,000 + C / 20 + (C + 1,573,000) / 11`. It gives
`C = 35,420,000 / 3`, so the grants are the floors of `1,771,000 / 3` and
`3,649,000 / 3`, or 590,333 and 1,216,333 shares.

Adding those grants back gives 11,806,666 shares. Adding the pool increase gives 13,379,666
shares for pricing. The exact round price is `4,400,000 / 6,689,833` dollars, between the
cap prices of about $0.33879166 and $0.67758332. This verifies both conversion choices.
At the whole-capitalization quotes the SAFE fractions are 3/10 and 3/11 share. The financing
issues 3,344,916 shares with 1/2 share unused, leaving `2,200,000 / 6,689,833` dollars unaccepted.
The 3,344,916 shares split into 2,508,687 lead, 344,596 pro rata and 491,633 other shares.
SAFE B's 1,216,333 conversion shares join those new shares in the same class, for 4,561,249
round preferred shares. The class totals and the participant totals both give 16,724,582
fully diluted shares at close.

The guide uses its displayed $0.6577 quote to calculate 1,216,360 SAFE B conversion shares
and 3,344,990 new shares. Its 1,216,360-share figure feeds the 590,334-share SAFE A result.
It uses 10.3% as the pro rata rate. The fixtures use the exact round price and SAFE B’s
actual fraction of conversion capitalization. [Guide, PDF pp. 22–24][yc-seed]

## Verification and distribution

The adjacent Vitest check uses built-in integer arithmetic to reconcile the prices,
whole-share entitlements, residual cash and ownership independently of the engine.
The test reads local JSON and makes no external calls. The fixtures contain mathematical
values and original explanations. This work introduces no configuration, API, dependency
version or licensing changes.

[yc-documents]: https://www.ycombinator.com/documents
[yc-guide]: https://bookface-static.ycombinator.com/assets/ycdc/SAFE%20User%20Guide-a47c6588327d73aa2799e61ed7c2cae9f1a0ee9acfa9c43b62039dc06e715832.pdf
[yc-a]: https://bookface-static.ycombinator.com/assets/ycdc/SAFE%20User%20Guide-a47c6588327d73aa2799e61ed7c2cae9f1a0ee9acfa9c43b62039dc06e715832.pdf#page=19
[yc-seed]: https://bookface-static.ycombinator.com/assets/ycdc/SAFE%20User%20Guide-a47c6588327d73aa2799e61ed7c2cae9f1a0ee9acfa9c43b62039dc06e715832.pdf#page=22
[series-a]: ../packages/equity/test/golden/safe-published-series-a.json
[series-seed]: ../packages/equity/test/golden/safe-published-series-seed.json
