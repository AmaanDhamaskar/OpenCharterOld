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

`beforeMovements` and direct stock schedule tranches use units of the original
issuance. A direct stock acceleration records shares in the basis of its security at
the transaction's position in T16 replay order. Exact normalization divides the
recorded quantity by the cumulative split ratio since issuance. A class split comes
before same-day accelerations and issuances in T16 order. The acceleration must fit
the schedule's precision in recorded or original share units. This allows three shares
recorded after a two-for-one split to consume 1.5 original shares. It also preserves
fractional quantities after reverse splits when they represent whole original shares.
Exact normalization preserves original tranche dates and rounding. The dated snapshot
retains the original acceleration and its quantity. Later splits affect only the
current balances.

Terms-only `FRACTIONAL` schedules retain exact ratios within the arithmetic bounds.
For ten shares split three-for-one, a one-share acceleration vests 1/3 of an issuance
share and leaves 29/3 unvested. The current balance is one vested share and 29
unvested. Explicit rows take precedence over legacy terms and retain the ten-place
reporting limit, as do the other bounded schedule policies.

An acceleration on a retired certificate leaves `beforeMovements` and descendant
vesting unresolved with reason `unsupported_acceleration_basis` and the acceleration
transaction ID. The same result applies when normalization exceeds the schedule's
precision limit. The original issuance and available trigger amounts remain available.
The replay checks schedule bounds and recorded accelerations. It uses every known
exact split basis to check donor capacity.

The original remains in the result after all its stock is cancelled, repurchased or
otherwise disposed. T21 can use the trigger ID, date and issuance to identify a potential
83(b) review for the original holder. The
evidence supplies no tax conclusion, deadline or filing status. A transfer or replacement
certificate carries its inheritance without creating a new original issuance trigger.

## Current positions

`current` contains the T16 positions carrying restriction evidence, in security ID
order. Join by security ID. Each row contains the exact T16 outstanding position, vesting
amounts and a separate `originAllocation`. A resolved vesting result sums to the
position's exact outstanding shares. Independently recorded successor terms can leave
vesting unresolved even when origin allocation is known. The position and T15 snapshot
retain the movement, holder, class, split and issuance sources.

A resolved `originAllocation` lists the original security IDs represented in the lot.
`includesUntrackedStock` indicates that some shares lack original restriction evidence,
as when a consolidation includes ordinary stock. A partial movement from a mixed-origin
lot leaves each descendant's allocation unresolved, even if its vesting quantities are
exact. The unresolved allocation gives `possibleSecurityIds`,
`mayIncludeUntrackedStock` and `unresolvedMovementIds` identifying where the allocation
became uncertain. Later movements, splits, consolidations and cutoffs preserve that
uncertainty.

A whole transfer or single replacement carries the full balance. A class split multiplies
the balances by its exact ratio while the lot is outstanding. A split-related reissue
carries the already adjusted balance. A consolidation adds supported balances and retains
the distinct original security IDs. A partial disposition or a movement to multiple lots
can carry a known uniform balance. A mixed balance requires allocation evidence to
identify which quantities moved. Successor terms that compete with inherited terms and a
conversion carrying unvested shares require explicit allocation as well. An unresolved
vesting result gives a reason and source ID and stays unresolved through later movements
in that replay.
Future cutoffs reevaluate the dated original evidence. Where every share of a known
original is vested at the new cutoff, the original schedule can establish the full vested
balance despite earlier uncertainty over which shares moved. This calculation tracks
recorded vesting evidence. It grants no release or change of rights.

T20 uses `stock.positions` to count outstanding shares once and overlays `current` for
the stock vesting breakdown. Show vesting quantities whenever resolved and label any
unresolved origin allocation separately. Describe candidate sources as possible and
apply holder access controls before presenting any evidence. Use `awards` to report
unconsumed rights and pending settlements.
`originals` is historical evidence and adds no shares to any ownership or dilution total.

## Work and validation

The T75 schedule helper charges direct stock against the same limits per reconciliation
as awards, including all dated precision attempts. Each projection allows 150,000
estimated expansion slots and 12,000,000 weighted work units. Stock lineage allows
100,000 units for origin links, traced issuances, movement results, consolidation
sources, unresolved movement links and split updates. A limit returns a fixed error
with no partial result. The acceleration basis pass visits only original lots with
direct acceleration evidence and is bounded by T16's split position update limit.
The engine reads only validated OCF objects. All quantities use exact arithmetic.
The module is internal and adds no configuration, public export or dependency. It
uses the existing [OCF v1.2.1 schema validation and licensing](decisions/0016-ocf-validation.md)
with Ajv 8.20.0. The application code remains AGPL-3.0-or-later.
