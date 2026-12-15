# Approved scenario openings

T40 calls the internal `deriveScenarioBaseline(records, asOf, pool)` for a
ledger-backed scenario. Supply all OCF objects from one authorized, approved
ledger revision and an inclusive civil cutoff. Bind the revision identifier,
cutoff, and exact pool choice to the user's confirmed scenario input. Resolve
the same revision and recompute the opening on replay. The calculator accepts
the source records directly and builds a fresh [T20 cap table](cap-table.md).
The caller establishes revision completeness, provenance and read authority.
This API performs no I/O and never posts to the ledger.

## Pool choice and reporting unit

Supply a reserved scenario `holderId` and a destination `classId`.

- `kind: "plan"` selects one dated OCF plan by `planId`. Its sole recorded class
  must be the selected common class. Other plans must have zero available
  shares. Repeated or ambiguous OCF assignments fail.
- `kind: "existing-class"` selects a dated common class with zero opening pool
  shares when no plan has positive availability.
- `kind: "new-class"` selects a scenario-only class with zero opening shares
  and no positive OCF reserve. It is denominated in the existing reporting
  unit for simulation. When the ledger has no positive positions, the selected
  pool class establishes the unit.

The synthetic identifiers must be distinct and unused by any OCF object or
security in the supplied revision, including objects dated after the cutoff.
An existing pool destination uses the same class as the reporting unit. T40
must also keep the reserved holder ID out of buyer and conversion allocations.

## Calculator handoff

- Pass `opening` to [T93](scenario-ownership.md). Its holder rows and pool
  bucket sum to the independently computed T20 denominator. Class rows group
  the same exact equivalents by source class and include the pool once.
- Pass `grantedShares` and `opening` to [T100](pool-financing.md). The grant
  basis covers outstanding unexercised awards under the selected plan. Issued
  stock, pending delivery, expired awards, and charges awaiting return do
  not contribute to this basis. The available pool comes from T19's dated
  accounting. Both quantities already enter the fully diluted opening through
  their respective balances.
- Use `outstanding.positions` to derive waterfall inputs. The quantities are
  native outstanding stock and their exact reporting equivalents, with source
  IDs. A cross-class native total is a count of units across classes. Use each
  class's native quantities for class terms and its reporting equivalents
  where the waterfall requires common equivalents. T40 supplies the confirmed
  waterfall terms and elections.
- Match unpriced contracts by security ID against confirmed conversion inputs.
  The result preserves their recorded principal, currencies, holders and
  source object IDs separately from diluted shares. T40 validates the chosen
  instrument terms, currency, and supported financing path.

T40 must propagate failures for incomplete histories or replays, incompatible
units, ambiguous pools, identifier collisions, or ownership bounds. A fractional
position fails even when multiple fractional positions sum to an integer. The
module takes the exact quantity and never rounds a reporting share. Explicit
hypothetical openings for the published examples use their separate path.

The fictional Lumen fixture reconciles 9,250,000 outstanding shares, 300,000
options and 450,000 available shares to 10,000,000 common equivalents. This
internal module uses the existing exact equity calculations and pinned OCF
validation. It adds no configuration, package exports or dependencies.
Application code is AGPL-3.0-or-later.
