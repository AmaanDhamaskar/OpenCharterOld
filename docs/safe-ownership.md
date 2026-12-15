# SAFE ownership stages

The internal `simulateSafeOwnership` function in
`packages/equity/src/safe-ownership.ts` composes SAFE financing with reconciled
ownership for one scenario. Pass one confirmed fully diluted opening snapshot
with independent holder and class totals and a separate available pool.
The operation derives pricing capitalization inputs, existing pro rata holdings,
and the pool destination from that snapshot. A holder can qualify for
participation through SAFE conversions alone. A participant must own positive
whole shares by the end of conversion.

Supply one uppercase three-letter currency code for all money inputs and confirm
that the amounts use that currency before calling. Money uses exact decimal
strings in that common unit. A post-money quote includes the base cash target
in both participation modes. The operation subtracts that target exactly
before calculating the round price. The realized post-money valuation uses
accepted proceeds from base and extra shares.
[SAFE financing](safe-financing.md) · [Priced round](priced-round.md)

Supply a fixed nonnegative whole-share pool increase as a `bigint`. The opening
pool's holder ID and designated class are reserved from SAFE and cash issuance.
The opening class may include granted and promised shares. The pricing basis
can include or exclude SAFE conversions as specified by the financing terms.
Pro rata participation uses whole shares after conversion and before pool
expansion. SAFE cap and discount terms, MFN elections, rounding and tie breaks
follow the SAFE financing rules.
[SAFE conversion](safe-conversion.md)

The result returns the T50 financing trace and the T93 before and after
ownership for three successive stages:

1. Aggregate whole SAFE grants by holder and class, then apply conversion.
2. Add the fixed increase to the opening pool bucket and its designated class.
3. Add the whole cash shares placed with base and extra buyers.

The ownership after these stages must match the ownership from applying the
combined T50 deltas. Each stage reconciles the holder and class totals
independently. The pool-stage fully diluted total includes conversions even
when the financing price uses a basis that excludes them. Zero grants and
allocations retain their trace entries. Unallocated whole cash shares, unissued
fractions and unspent cash remain in the financing result outside ownership.
[Scenario ownership](scenario-ownership.md)

The operation inherits the exact decimal, quantity and list limits of the
underlying calculators. It rejects unsupported terms, conflicting destinations
and inconsistent balances. The caller validates and authorizes external inputs
before calling this pure calculation. Tests exercise both published examples
with their original expectations, including SAFE B's participation.
[Published examples](equity-safe-examples.md)

This internal API uses the existing AGPL-3.0-or-later equity package at version
`0.0.0`. It introduces no configuration or dependency changes and performs no
I/O or ledger writes.
