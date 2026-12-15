# Dated award vesting balances

T20 calls `reconcileAwardVesting(instruments, terminationEvidence?)` with a successful
[dated instrument replay](instrument-replay.md) for one authorized ledger revision. The module
uses that replay's validated, inclusive civil cutoff. It returns a fixed error and a source
object ID where available, or the complete reconciliation. Use a different checked replay
for a different ledger revision or cutoff.

## Award quantities

Each position retains its current T17 award, original grant and inherited plan and class.
Both OCF compensation aliases use the same calculations. `vestedQuantity` and
`unvestedQuantity` are exact amounts that sum to the remaining quantity on the award.
`stoppedQuantity` is the unvested portion stopped by effective termination. Options report
whole `exercisableQuantity` and RSUs report whole `releasableQuantity`. Explicit early
exercise can make unvested shares exercisable before termination. For schedules with
fractional vesting, the whole shares available for exercise or release are rounded down.
At each cutoff, replay starts with the smallest scale that represents explicit vesting rows
and visible acceleration quantities. Whole-share rounding is the default for integral evidence.
For a template with materialized rows, replay chooses the first scale at which T18
reconciles both the rows and the dated accelerations. Rounding can change row coverage,
the pending portions, and the quantities available at the original dates and sources of
acceleration donors. Replay tries finer scales through T18's ten-place limit when one
of those checks fails. Every attempt uses the same dated evidence. If all supported
scales fail, replay returns the final T18 error, unless the aggregate work guard is
reached first. Legacy condition schedules retain their stated OCF allocation policy.

For example, take a one-share grant with ordered portions of 0.05, 0.05, 0.05 and 0.85.
The first and third portions are scheduled for February 29, and the other two share a
pending milestone. A February 29 row of 0.10 can look pending at scale one, with zero
shares available to fund a February 1 acceleration. At scale two the two dated portions
supply 0.05 each, so the acceleration vests 0.10 on February 1 and leaves 0.90 unvested.
A 0.20 acceleration still exceeds the dated balance at every supported scale.

Each exercise or release consumes rights on its transaction date. Use the [T18 schedule](equity-vesting.md)
from the original grant with the starts, events and accelerations visible through that date.
Evidence recorded on the same civil date applies through the end of that date. Movements then
consume quantities in T17 order. Allocate vested rights first. Early-exercised shares consume
the earliest subsequent vesting quantities in the cumulative grant schedule. At each later
cutoff, gross vesting first covers rights already consumed, and the unused portion becomes
the remaining vested quantity.

A whole transfer to one successor carries the original schedule, along with prior consumption.
Transfers are permitted through the effective expiry date, inclusive. Cancellation can retire
an expired award. A transfer to multiple recipients, a partial transfer, or a partial cancellation
requires all remaining shares to be vested, using vesting through expiry for a later cancellation.
Full cancellation needs no allocation.
Existing T17 restrictions on materialized successor schedules continue to apply. An explicit
vesting event, start or acceleration on a successor requires allocation terms outside this
replay contract.

## Termination and expiration

Supply at most one verified T18 termination record per original grant. Use a grant-specific
`securityId`, `date`, `evidenceId` and applicable OCF reason. A holder status change alone
provides no grant termination. Vesting stops after the recorded civil date and only vested
shares can be exercised from the termination date onward. Previously early-exercised stock
keeps its schedule through termination.

A recorded option with at least one whole vested share remaining at termination requires exactly one explicit
`termination_exercise_windows` entry matching its termination reason. There is no default
window. An option without a whole vested share remaining keeps its explicit expiration, if any.
Add the nonnegative integer period to the civil termination date. Days are calendar
days. Months and years preserve the day where possible and clamp to the last day of the
destination month otherwise. A zero period ends on the termination date. The earlier of
that date and the grant's explicit expiration is the last exercisable date, inclusive.
If the award already expired before termination, its existing expiration governs.
RSUs can release remaining vested amounts through their explicit expiration, when present.
RSU release uses the vesting stop and has no option exercise window.

The result partitions unused balances into `outstanding` and `expired` in security ID
order. Expired balances retain vesting evidence through their last eligible date and have
zero exercisable and releasable quantities. Outstanding balances can include stopped shares
awaiting disposition. T19 owns the accounting for grants committed to a plan and shares
returned to the pool.

## Settlement and resulting stock

Each `settlement` item links the T17 movement and its issued or pending settlement, with
the portions vested and early-exercised on the movement date. A pending release consumes
rights immediately. It contributes issued stock only when the linked stock issuances enter
T17's `stock.positions` on the settlement date.

Each `stockRestrictions` item links an early exercise to its original resulting stock
issuance and T18 grant schedule. The restriction reports what portion of that original
issuance remains exposed to repurchase under the originating vesting schedule. It can fall
to zero while keeping the original evidence. The schedule continues beyond an expiration of
the unexercised award. An early exercise producing more than one stock issuance requires
explicit allocation and is unsupported.

Use T17 stock positions to count current stock after transfers, splits, cancellations and
repurchases. The restriction evidence describes the original lot. A T20 projection can find
that evidence by original stock issuance ID through T16 parent links. A descendant or partial
repurchase can require its own allocation evidence before a current restricted quantity can
be determined. A recorded full repurchase removes the stock position while preserving the
original award consumption and restriction evidence.

## T20 verification

At the fictional Lumen Labs cutoff of December 31, 2025, one option has 300,000 unconsumed
shares. Of these, 50,000 are vested and exercisable from the December 1 acceleration, and
250,000 remain unvested. The 25,000 exercised shares are included in the 9,250,000 current
issued common shares. The 50,000 cancelled options have no position. There is no pending
delivery or early exercise. The RSA retains its stock issuance and separate T18 vesting
schedule. The [award golden](../packages/equity/test/golden/award-vesting-balances.json) also
checks conservation and stock restriction evidence across partial early exercises and a
full repurchase.

The reconciliation indexes vesting transactions once and reuses the latest per-grant schedule
for cutoffs with the same evidence and termination state. It uses cumulative amounts and
binary searches to check movement dates without traversing each schedule again. The per-run
guard charges up to 150,000 estimated expansion slots for explicit rows, installments,
dependencies and evidence. It also limits weighted schedule work to 12,000,000 units.
Every precision attempt uses both budgets, including attempts that return an error. The work
charge includes upper bounds for legacy ancestry searches, descendant merges, related-condition
scans, date propagation, and same-day dependency and sibling ordering. It also covers
contingent calendar checks and potential historical resolutions inside T18. An exhausted bound returns `calculation_limit` with no
partial result.

This is an internal pure calculation. There are no new configuration keys, public exports
or dependencies. It uses the existing exact arithmetic, T05 Ajv 8.20.0 and pinned
[OCF v1.2.1 validation and schema licensing](decisions/0016-ocf-validation.md).
The application code is AGPL-3.0-or-later.
