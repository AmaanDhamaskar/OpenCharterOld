# Fully diluted positions

`buildDilutedPositions(instruments, { awardVesting, plans, warrants })` is an internal
calculation for T20. Use one successful [instrument replay](instrument-replay.md)
of the authorized ledger revision. Pass the results of
[award vesting](award-vesting-balances.md) and [plan replay](equity-plans.md) from
that instrument result, and [warrant replay](warrant-replay.md) from its stock
result at the same inclusive civil cutoff. Each passed result must come from
that checked revision, including when it reports a failure. The calculation
builds and returns one [T87 conversion basis](conversion-basis.md) for reuse in
the other cap table views.

## Dilution policy

- Current stock contributes its closing replayed quantity. Stock issued as an RSA,
  upon an exercise, upon an RSU delivery or upon a recorded convertible conversion
  enters through the same stock positions. Stock that was disposed of leaves
  through stock replay.
- Each T75 outstanding award contributes its full remaining balance, including
  unvested amounts. A stopped allowance awaiting disposition remains part of that
  balance through its effective expiry. T75's expired balances leave the view.
  An exercise or release consumes the award before the resulting stock enters.
  A pending delivery contributes the consumed share amount to the award's holder
  and class until the recorded delivery date. Its movement ID, settlement date and
  result security IDs remain visible. From the delivery date onward the resulting
  stock contributes through stock replay.
- A T74 outstanding warrant contributes its issuance quantity only when T74
  identifies it as exact and resolves its target class. Estimated, bounded and
  missing quantities remain visible with their provenance. Expiry follows T74,
  including the expiration day. A recorded exercise retires the warrant and its
  resulting stock contributes through stock replay. An unresolved automatic
  settlement makes the view incomplete.
- Each plan contributes its T19 closing availability once, which already takes
  account of awards, stock and explicit returns. The available holder bucket has
  a null ID. A positive reserve needs one recorded source class. A multi-class
  plan retains its candidate classes and unallocated amount. Zero availability
  needs no unit for a contribution of zero. Negative availability remains
  visible as an overdrawn reserve and contributes no shares. Recovery by the
  cutoff allows a complete view. T19 retains earlier overdraw evidence.
- Outstanding convertible instruments are shown separately in
  `unpricedInstruments` with holder, issuance provenance, exact principal and
  currency. The dilution calculation assigns them no conversion price, class or
  share amount. Recorded conversion results enter through stock replay.

## Reconciliation and evidence

Each entry keeps its holder, original replayed share units and source class
where known, together with source object IDs. For stock these identify the
issuance, parent and latest split when present. Rights identify their current
and original issuance. Reserves identify the plan and current authorization
source. The underlying replays carry the dated transaction, grant and reserve
histories. A null class ID groups entries without an established source class.
Entries are sorted by source object ID, and rows are sorted by holder or source
class ID with null last.

For positive shares, T87 supplies the reporting class and exact equivalent when
the applicable terms are resolved. Any whole-share rounding is reported as
T87 evidence. Both holder and class rows sum the exact equivalents. A complete
view uses one reporting class and one overall denominator for both directions.
`percentage` is an exact percentage from 0 to 100. A complete zero total carries
a null basis class and supplies no percentages.

When `total.kind` is `unavailable`, every row's percentage is null.
`knownTotal` on the result and each row summarizes the available normalized
quantities, which may itself be unavailable for incompatible bases or numeric
limits. Each entry keeps its own quantities and problem codes, even when a
subtotal is unavailable. Result problems also cover missing required amounts,
unresolved terms, overdrawn reserves and unsuccessful replays. The replay
diagnostics carry the stage, fixed code and source ID when available. If T75
fails or its cutoff disagrees, T17's recorded award amounts and pending
movements remain visible as partial evidence. A failed T19 or T74 result
supplies no reserve or warrant positions.

The calculation traverses each dated position and settlement collection once
and never replays transaction history. Group construction and aggregation visit
each entry a fixed number of times. Sorting provides deterministic order. The
checked OCF input limits bound the entry and reference counts. The T87 limits
bound rational summation. The engine computes each percentage as one exact
ratio and reduces it before checking the 512-digit limit on each component.
If any row subtotal or reduced percentage exceeds its limit, all percentages
are withheld.

The [diluted golden case](../packages/equity/test/golden/diluted-positions.json)
derives holder and class totals across dated exercises, a pending delivery and
an exact 3-to-2 reporting ratio. The separate fictional Lumen fixture checks
9,250,000 issued shares, 300,000 outstanding options and 450,000 available
shares for a total of 10,000,000 common equivalents.

This pure calculation adds no configuration, public exports or dependencies.
It uses the project's AGPL-3.0-or-later code, existing exact arithmetic and
[pinned OCF v1.2.1 validation and schema licensing](decisions/0016-ocf-validation.md).
