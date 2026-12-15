# Priced round assumptions

`priceRound` in `packages/equity/src/priced-round.ts` simulates one new-money share class in a
single currency. The caller supplies amounts in common currency units and the whole-share
capitalization after any conversion and pre-financing pool increase. The caller checks
currency consistency and supplies authorized, scenario-local class and holder identifiers.
Every buyer appears once, as a cash check, a pro rata participant or the remainder buyer.

## Price and placement

The base cash target is the quoted round size. For a pre-money quote, divide the valuation by
the pricing capitalization. For a post-money quote, first subtract the base cash target. The
quoted post-money valuation applies to the base cash target in both participation modes.
The realized post-money valuation adds proceeds from all placed shares to pre-money.

1. Divide base cash by price and floor to get the maximum whole shares in the base. Divide each
   cash check by the same price and floor separately. The stated checks must fit the base cash
   target.
2. In `included` mode, multiply the whole base share target by each participating holder's
   ownership fraction and floor separately. Checks and included participants must fit the base
   shares in full at their floored counts.
3. An explicit remainder buyer gets all remaining whole base shares. A scenario without that
   buyer can return unallocated shares. Report zero-share allocations alongside filled ones.
4. In `extra` mode, place the base checks and remainder before computing any participation.
   For placed base shares `B` and combined participating ownership fraction `F`, the joint
   issuance before rounding is `B / (1 - F)`. Multiply by each participant's fraction
   and floor separately. Extra shares use the base price. Combined ownership must be below
   100% for this calculation.

Each ownership fraction divides the participant's ownership shares by the caller's explicit pro
rata capitalization. This can differ from the price denominator. For the published SAFE cases,
the pricing denominator includes the financing pool increase and the pro rata denominator uses
fully diluted conversion capitalization before that increase. Use included participation and
a remainder buyer for those cases. [Published SAFE examples task](tasks/M2/M2-T03-safe-examples.md)

## Exact amounts and deltas

Each holder delta reports the whole share count, its exact entitlement before flooring, the
exact price times the placed shares and the cash value of that holder's discarded fraction.
The class delta sums the base and extra holder deltas. Sort buyers by ID with a locale-independent
string comparison, including ties in checks and ownership. Whole shares from the base that were
left available by earlier floors can go to the named remainder buyer.

The base residual is base cash target less base proceeds. It covers the fractional share at the
round level and any unplaced base shares. A buyer's discarded fraction can make base capacity
available to the remainder buyer, so summing buyer rounding residuals can give a different
figure from aggregate unspent cash. Extra residual is the cash value of exact extra entitlements
less proceeds from placed extra shares. Total unspent cash sums the base and extra residuals.

## Validation and boundaries

The calculator caps inputs at 1,000 buyers, 128 UTF-16 units per identifier and 128 decimal
digits per whole-share count. Money uses the T02 decimal grammar with at most 128 digits and
64 fractional places. It rejects nonpositive amounts, a base cash target below one share,
inconsistent capitalization, duplicate buyers and overallocated rounds. The included
participation fraction can reach 100% when the allocated shares fit the base.

The calculator captures and validates its input before pricing or allocating shares. Pass
plain records with own data properties and dense arrays of buyer records. Frozen records and
arrays are supported. Unsupported fields, accessor properties, inherited terms and extra
array properties are rejected. The 1,000-buyer limit applies across both lists and the
remainder buyer. Validation errors omit supplied identifiers and term values.

The caller validates and authorizes external input before reaching this internal module.
The computation has no I/O, persistence or model calls. Golden cases use fictional buyers
and exact integer or reduced-ratio strings. This task adds an internal TypeScript entry point
using existing T02 arithmetic under AGPL-3.0-or-later. It needs no configuration, public
package API, dependency version or licensing changes. [Exact arithmetic](decisions/0015-equity-arithmetic.md)
