# Scenario ownership and differences

The internal calculator in `packages/equity/src/scenario-ownership.ts` reconciles
one fully diluted ownership stage and compares snapshots on a common whole-share
basis. T40 supplies a verified opening scenario and composes the financing
stages. T44 supplies two authorized, comparable completed snapshots. The
calculator uses only the balances and stage data passed to it.

## Reconcile each stage

Pass a separately confirmed `fullyDilutedShares` total and explicit holder and
class rows with stable IDs, whole `bigint` shares and optional display labels.
Report the available pool separately from holders using `availablePool`. Its
holder ID is reserved for that bucket. Its shares also belong in its designated
class balance, which can include granted or promised shares. Supply a zero-share
pool bucket when the scenario has no available pool. Both the holder sum plus
the pool and the complete class sum must equal the supplied total.

`applyScenarioOwnershipStage` accepts T50's `holderDeltas`, `classDeltas`,
`closingFullyDilutedShares` and optional `poolIncrease`. A pool increase must
match the reserved holder delta, use the opening pool class and be included in
that class's increase. Its shares affect the denominator once. Each stage
validates the opening and closing balances independently. Duplicate IDs on an
axis, missing or malformed values, negative ending balances and mismatched
totals raise errors. A positive delta can introduce a new row. A row reduced
to zero retains its ID and label. The frozen `after` snapshot can be passed
to the next stage.

For a breakdown of T50, apply its whole SAFE conversion deltas, the explicit
pool increase and the issued cash allocations in sequence, each with the
corresponding independent capitalization total. The combined T50 result gives
the same closing snapshot. Pro rata pricing and terms stay with T50 and T40.
Unallocated whole shares, unissued fractions and unspent cash stay in the
financing trace. Ownership counts only the reconciled whole balances, including
the explicitly supplied pool. [SAFE financing](safe-financing.md)

## Compare snapshots

`compareScenarioOwnership` revalidates both balances. It aligns each axis by
ID in ascending JavaScript string order and reports the available pool as a
separate line. The snapshots must share the reserved pool holder ID. A row
on one side carries a presence flag and zero shares on the other side. Identical
labels have no effect on matching. With a nonzero denominator, a zero balance
has exact zero ownership. With a zero denominator, the percentage and any
percentage-point change involving it are undefined and returned as `null`.

Each row exposes whole shares and its exact percentage, plus signed changes in
shares and percentage points. Percentage points are computed by subtracting
the exact percentages before formatting. Display values use ASCII digits, a
period as the decimal separator and no grouping. Percentages and percentage
points use four decimal places by default with half-even rounding. Positive
displayed changes have a plus sign. A change rounded to zero has no sign.
Precision is configurable from 0 to 64 places. Each input balance or delta
list is limited to 10,000 rows, and each resulting axis is limited to 10,000
rows before two snapshots are aligned. Share counts have at most 128 decimal
digits. IDs and labels have at most 128 and 256 UTF-16 code units respectively.

Tests run the two published SAFE examples through T50 and use their independent
whole-share expectations at conversion and close. The comparison golden
subtracts the resulting fractions by cross multiplication. A synthetic cash
round checks that unallocated and fractional shares stay outside ownership.
[Published examples](equity-safe-examples.md)

The calculator performs no I/O and has no ledger write path. It adds an internal
TypeScript API under AGPL-3.0-or-later with no new configuration or dependencies.
