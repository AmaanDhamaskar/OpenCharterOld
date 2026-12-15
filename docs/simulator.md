# Equity simulator

Open the simulator from the Equity dashboard. Admins and members with the
Equity scope can choose a dated approved opening or the fictional Series A
SAFE example. The approved opening uses the UTC date inclusively and displays
the ledger revision verified when the editor opens. The fictional preset
contains editable inputs derived from the
[published worked example](equity-safe-examples.md).

Enter the round size, currency, pre- or post-money valuation, cash issuance
class and investor checks. Add a remainder buyer to place the remaining base
cash shares. For priced rounds, choose a fixed pool increase or a minimum
available pool fraction such as `0.10` for ten percent. Choose the pool
destination, class and timing explicitly. SAFE and note routes use a fixed
increase. The SAFE route increases the pool pre-money.

The structured editors take the corresponding fragments of the
[versioned engine input](equity-simulation.md). Enter JSON arrays for
`instruments`, `notes`, pro rata holder IDs and exit class elections. The
fictional opening editor takes the complete hypothetical `baseline`
object. Use decimal strings for money and rates, whole-number strings for
shares and exact dates for note accrual. For an approved opening, confirm
conversion terms against the displayed security IDs, holders and principals.
Enter exit proceeds to calculate the waterfall with the supplied class
elections. The illustrative exit terms on the fictional preset are editable
assumptions.

Confirm inputs and simulate to submit the scenario. The server action retains
the verified opening binding, assembles a strict envelope and uses the
[authorized simulator session](simulator-session.md) to recheck current
authority and revision before returning server-rendered results. Reopen the
date or preset if the binding changes. Each result shows hypothetical
ownership, financing, conversions and any exit payouts. You can scroll
result tables with a keyboard. The simulator is read-only and performs no
save, share or posting operation.

The route adds no public API, configuration or dependencies. It uses the
workspace's existing Next.js 16.4.6, React 19.3.1 and Zod 4.6.7 dependencies. Application code
remains AGPL-3.0-or-later.
