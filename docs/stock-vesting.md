# Dated stock vesting and restriction evidence

Call `reconcileStockVesting(instruments, terminationEvidence?)` with the successful
[T17 instrument replay](instrument-replay.md) for one authorized ledger revision. It uses
the replay's inclusive civil cutoff, [T16 stock positions](stock-replay.md) and
[T75 award reconciliation](award-vesting-balances.md). Optional termination evidence
follows the T75 grant-specific contract. A new date requires a fresh checked replay.

## Historical issuance evidence

`originals` retains each stock issuance marked RSA or carrying stock vesting evidence, and
each lot resulting from a T75 early exercise. It includes the issuance, trigger transaction,
original issued quantity, schedule and exact vesting quantities at the trigger and cutoff
where the evidence permits. Early exercise uses the T75 exercise date and settlement
amounts. The attached schedule identifies the originating award, including its
terms, dated tranches and any effective termination. For direct stock, T18 resolves the
issuance schedule with the evidence visible on each relevant date. A direct RSA without
terms or rows uses the OCF default of full vesting at issuance and retains its RSA evidence.
Ordinary stock legends alone give no dated vesting schedule. Transfer, repurchase and
other restrictions can require separate evidence.

`beforeMovements` uses units of the original issuance. The original remains in the result
after all its stock is cancelled, repurchased or otherwise disposed. T21 can use the trigger
ID, date and issuance to identify a potential 83(b) review for the original holder. The
evidence supplies no tax conclusion, deadline or filing status. A transfer or replacement
certificate carries its inheritance without creating a new original issuance trigger.

## Current positions

`current` contains the T16 positions carrying restriction evidence, in security ID
order. Join by security ID. Each row includes the original security IDs and the exact T16
outstanding position. If independently recorded successor terms have no traceable
restricted original, its unresolved row identifies that evidence. The position and T15
snapshot retain the movement, holder, class, split and issuance sources. A resolved row's
vested and unvested quantities sum to the position's exact outstanding shares.

A whole transfer or single replacement carries the full balance. A class split multiplies
the balances by its exact ratio while the lot is outstanding. A split-related reissue
carries the already adjusted balance. A consolidation adds supported balances and retains
the distinct original security IDs. A partial disposition or a movement to multiple lots
can carry a known uniform balance. A mixed balance requires allocation evidence to
identify which quantities moved. Successor terms that compete with inherited terms and a
conversion carrying unvested shares require explicit allocation as well. An unresolved row
gives a reason and source ID. It stays unresolved through later movements in that replay.
Future cutoffs reevaluate the dated original evidence. Where every share of a known
original is vested at the new cutoff, the original schedule can establish the full vested
balance despite earlier uncertainty over which shares moved. This calculation tracks
recorded vesting evidence. It grants no release or change of rights.

T20 uses `stock.positions` to count outstanding shares once and overlays `current` for
the stock vesting breakdown. Empty or unresolved evidence should remain distinguishable
in its presentation. Use `awards` to report unconsumed rights and pending settlements.
`originals` is historical evidence and adds no shares to any ownership or dilution total.
Keep holder access scoped to the authorized position and authorized evidence.

## Work and validation

The T75 schedule helper charges direct stock against the same limits per reconciliation
as awards, including all dated precision attempts. Each projection allows 150,000
estimated expansion slots and 12,000,000 weighted work units. Stock lineage allows
100,000 units for origin links, traced issuances, movement results, consolidation
sources and split updates. A limit returns a fixed error with no partial result.
The engine reads only validated OCF objects. All quantities use exact arithmetic.
The module is internal and adds no configuration, public export or dependency. It
uses the existing [OCF v1.2.1 schema validation and licensing](decisions/0016-ocf-validation.md)
with Ajv 8.20.0. The application code remains AGPL-3.0-or-later.
