# SAFE financing with a fixed pool increase

The internal `financeWithSafes` function in `packages/equity/src/safe-financing.ts` composes
SAFE conversion and priced cash allocation for the simulator. Pass the confirmed existing
fully diluted total, a pre-money valuation in the scenario currency, an explicit whole-share
pool increase, and the SAFE conversion choices. The caller normalizes any post-money
quote to its exact pre-money amount and confirms that all money uses one currency.
[SAFE conversion terms](safe-conversion.md) · [Priced cash allocation](priced-round.md)

The SAFE calculator supplies the exact round quote and its whole pricing capitalization.
That capitalization includes the fixed pool increase and includes all SAFE conversions
when the caller selects that pricing basis. Cash allocation uses the same valuation and
pricing capitalization and checks that its quote matches exactly. Pro rata participation
uses the whole converted capitalization before the pool increase. For each participant,
pass their confirmed existing ownership shares. The calculator adds all conversions for
that holder and rejects participating existing balances above the existing total in
aggregate. Cash checks, included or extra participation, and a remainder buyer follow the
priced round rules.

Map each SAFE instrument to its holder and supply class IDs for the cap and discount
outcomes used in the scenario. A SAFE that converts at the round price joins the cash class.
A positive pool increase requires its own holder bucket and class assignment, for example
available options and the option plan. The results include the exact SAFE and cash traces,
base and extra cash residuals, unissued fractions, and the closing fully diluted count.
The combined holder and class deltas include conversion, cash purchases and the pool
increase. Apply the conversion detail alone to show the intermediate ownership snapshot.
Base shares without a buyer remain visible alongside the fractional share residual.

The operation snapshots plain own data records and dense lists before calculation. It uses
the existing SAFE and priced round size and arithmetic limits. Unsupported terms and
inconsistent allocations raise errors. The caller validates and authorizes external
scenario inputs at its boundary. The calculation has no I/O, model calls or ledger writes.
The published Series A and Series Seed tests use unchanged independent expectations,
including SAFE B's participation before the pool increase. [Published examples](equity-safe-examples.md)

This adds an internal TypeScript API under AGPL-3.0-or-later. The package remains at
version `0.0.0` with the existing configuration, dependencies and public exports.
