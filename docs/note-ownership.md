# Confirmed note ownership

`applyNoteOwnership` in `packages/equity/src/note-ownership.ts` applies confirmed note
conversions as one [scenario ownership](scenario-ownership.md) stage. T40 supplies the
verified opening snapshot and chooses the sequence of scenario stages. The closing total
adds only the whole shares issued by these notes. The existing pool, separate cash
allocations and any other issuance follow their own stages.

## Confirmed pricing and terms

Supply a trusted `priceRound` result as `financing.round`, the explicit currency and
conversion date, and `basis: "independent-of-notes"`. The caller verifies that the quote's
price was established independently of the supplied notes. This basis excludes circular
combinations where note shares would change the round price through the pricing
capitalization, a pool target or another conversion. The caller also resolves any
participation and other financing interactions before using separate stages. The basis
label records that confirmation. It has no effect on pricing arithmetic.

Each note supplies a unique ID, a holder and class destination, and explicit terms from
the confirmed instrument. Both the note and the financing supply the same civil conversion
date. Principal and any cap use the financing currency. An applicable cap supplies
`basis: "fixed"` and a confirmed positive whole-share capitalization under the contract.
That capitalization must be resolved independently of the notes in this stage.
[Convertible note calculations](note-conversion.md)

Note terms contain decimal strings, the selected interest and pricing conventions, and
the rounding mode. The internal financing argument supplies the exact T07 price. The note
record has no price override, cash issuance or pool adjustment field. Validation rejects
unknown or accessor fields in note records and terms, duplicate note IDs, nonmatching dates
or currencies, and any destination using the reserved pool holder or class.

## Ownership and waterfall evidence

The result keeps each note's exact T49 conversion trace, including accrued and unconverted
interest, selected price and its sources, and both signed residuals. Zero-share notes
retain their trace. Aggregate holder and class deltas contain issued whole shares and are
sorted by ID. T93 verifies both axes against the same closing total and keeps the
available reserve separate. The notes are ordered by ID regardless of input order.

`classPrices` reports exact conversion prices from notes that issued shares. A matching
cash class also includes the T07 cash price when that round placed whole shares. Each
source retains its price. An incompatible class has status `mixed` and a null
`issuePrice`. A uniform class supplies an exact `{ classId, currency, amount }` candidate.
Each entry gives the opening class share count. Before passing the candidate to T97,
T40 must confirm that every eligible outstanding share has that issue price, including
any opening holdings and shares from other stages. This calculator does not establish
liquidation eligibility from fully diluted balances. [Liquidation waterfall](liquidation-waterfall.md)

The batch permits up to 64 notes. IDs have at most 128 UTF-16 code units. Ownership and cap
share quantities have at most 128 decimal digits and the trusted price has reduced components
below 10^256. The T49 limits for decimal strings and interest schedules continue to apply.
An empty batch validates the financing and the opening snapshot and carries the balances forward.

The internal TypeScript module performs no I/O, persistence, model calls or ledger writes.
It uses the existing AGPL-3.0-or-later equity package with no new settings or dependencies.
