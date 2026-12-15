# Equity simulation

The simulator computes a financing and optional exit from one confirmed opening. It uses the
same exact calculators for the interactive workspace and saved scenario replay. The engine is
pure and produces an immutable JSON result. It has no ledger write path.

## Input and replay

Import `parseSimulationEnvelope`, `simulateScenario`, `compareSimulatedOwnership` and
`SCENARIO_ENGINE_VERSION` from `@opencharter/equity/server`. The envelope has exactly three fields.
Set `version` to `1`, `engine_version` to `m2-scenario-1`, and `inputs` to the confirmed
`SimulationInputs`. Supply the scenario currency, one baseline, one financing and optional exit
terms. All share quantities and revision references use whole-number strings. Money and input
rates use decimal strings. Civil dates use YYYY-MM-DD. Unknown fields, types, versions and
unsupported term combinations are denied. Use `simulateScenario` to validate the complete
scenario against its opening as well as the JSON contract.

For an approved opening, set `inputs.baseline.kind` to `ledger`. Confirm its exact revision,
inclusive `asOf` date and [pool destination](scenario-baseline.md). Pass the complete authorized
immutable OCF prefix as the separate `{ revision, records }` argument. The revision must match.
The server adapter establishes read authority, company, provenance and completeness. The engine
derives the opening, grants, stock and unpriced contracts from those records. Every outstanding
convertible requires confirmed terms and a matching security ID, instrument type, holder,
currency and principal. A ledger with both open SAFEs and open notes falls outside these routes.
A note conversion date may equal the approved opening's inclusive `asOf` cutoff or come after it.
A saved result is recomputed from the versioned envelope and the exact recorded prefix. Apply
the persistence size and authority checks in the [private scenario contract](private-scenarios.md).

For the fictional preset or another explicit example, set the baseline kind to `hypothetical`.
Confirm the reporting class, diluted total, separate holder and class axes, available pool,
outstanding grants in the pool class and outstanding stock by class. Include both native and
reporting share quantities for each outstanding class. Pass the envelope by itself. The
[published examples](equity-safe-examples.md) use this path with fixed pool increases.

## Financing routes

| Kind | Capitalization and supported controls |
| --- | --- |
| `priced` | Price one cash class from opening diluted shares and any pre-money pool increase. A fixed increase or minimum available pool target can occur before or after the cash issuance. Included or extra pro rata uses positive opening holdings and the opening diluted denominator. An exact target requires the actual rounded allocations to match the calculator's aggregate assumption. Extra pro rata is supported with a fixed pool. |
| `safes` | Use one fixed pre-money pool increase, explicit round inclusion of SAFE conversions, and each cap's explicit pool inclusion. Confirm cap, discount, class destinations, MFN election, conversion rounding and tie-break. Pro rata uses opening holdings plus converted shares over the whole-share conversion capitalization, before the pool increase. |
| `notes` | Use one fixed pool increase and an explicit quote independent of note issuance, with a single conversion date. Confirm each note's principal, interest, day count, accrual, interest treatment, price choice, rounding and fixed cap basis if applicable. The quote and pool calculation exclude note shares. Notes convert before the pool and cash stages. The notes route supports fixed pool timing and independent cash allocations. |

Each route accepts a pre-money or post-money valuation. The latter subtracts the base cash target
to derive the pre-money valuation. The base cash target, explicit buyer checks, optional
remainder buyer and available pro rata terms determine placement. Whole cash shares are floored.
Unplaced whole shares and unspent cash remain visible. The result includes the quote,
capitalization and participation bases, conversion prices and residuals, actual allocations and
reconciled ownership at every stage. A target that disagrees with placed shares is rejected.

## Exit and display

Confirm terms for every class with positive outstanding stock at close. The engine derives
eligibility from native opening stock and whole simulated issuances. Simulated paid issuances
use a new class or the reporting class, with one reporting share equivalent for each simulated
share. Awards, promised options and the available pool stay on
the diluted view. Common classes use the reporting unit. Exit terms for recorded stock classes
must match the OCF class kind, including preferred classes with a one-to-one reporting ratio.
For a newly issued preferred class, the waterfall uses its exact financing price. Each such class requires one uniform exact
price. A preferred class combining opening and simulated stock is unsupported for exits.
A preferred class with only opening stock requires an explicit issue price. Confirm the
proceeds, seniority, preference multiple, participation and cap, conversion permission and
election, and payout scale. The allocation trace exposes unallocated proceeds and the rounding
residual separately.

Exact output values are reduced rational strings, with whole values emitted as integers in
strings. Use `financing.priceDisplay` for the round price at eight decimal places,
`ownership` and stage row display fields for percentages and changes at four decimal places, and
`payoutDisplay` for each class's amount at the requested scale. The exact values remain available
for inspection. Holder and class rows use stable identifier order. Compare two recomputed
results on the same authorized company and reporting basis with `compareSimulatedOwnership`.
The function also checks the opening kind and common pool identity.

The simulator adds no configuration or dependencies. It uses the repository's Zod 4.6.7 and
existing exact arithmetic under AGPL-3.0-or-later. The ledger route reuses the pinned OCF v1.2.1
validation described in [decision 0013](decisions/0013-equity-boundaries.md).
