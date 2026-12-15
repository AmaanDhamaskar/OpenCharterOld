# As-converted reporting basis

`buildConversionBasis(stock)` in `packages/equity/src/conversion-basis.ts` takes the successful value
of `replayStock(records, asOf)` for one authorized ledger revision. It shares the replay's inclusive
civil cutoff, OCF validation and [dated class terms](class-history.md). The returned rows keep each
original position, including its security, stakeholder, issuance, parent and latest split references.
The normalized quantity carries its source class, original replayed share count and reporting class.

## Choosing a unit

- Each visible common class starts with its own native share unit. Common stock stays in its own
  class even when the record offers a conversion right. Several common classes can coexist.
- Preferred stock uses a direct recorded right to one named common class. Distinct named targets are
  ambiguous. A right without a named target supplies no rate. When a single named destination exists
  alongside an unnamed future destination, only the named destination is considered. The class
  history decides whether the named right and any adjustment are unambiguous. An adjustment records
  a replacement mechanism and does not establish a target. Preferred-to-preferred paths do not
  establish a common reporting unit.
- A known quantity carries an exact reporting `equivalent` and, for conversions, the source class or
  adjustment object ID, effective date, ratio and rounding rule in `mechanism`. The basis class ID
  identifies the original common class record. `roundedShares` applies the mechanism's whole-share
  rule to that quantity alone (`CEILING` up, `FLOOR` down, `NORMAL` to nearest with half up for
  nonnegative shares). The reporting total uses exact equivalents. For example, two positions of one
  preferred share at 3/2 each contribute a total of 3 common equivalents. Flooring each separately
  gives two whole shares. Adding exact equivalents keeps reported ownership independent of how a
  holding is split across securities.
- Stock splits already affect the replayed input balance. The lookup uses that balance and the
  recorded dated conversion mechanism. A split supplies neither a second quantity adjustment nor an
  implicit change to a conversion ratio.

A reporting equivalent measures quantities in common share units at the end of the requested day.
An actual stock conversion has a recorded transaction, consumes outstanding stock and issues actual
shares in T16 replay. That replay uses the terms immediately before the transaction and verifies the
resulting issuances. The rounded reporting quantity describes the arithmetic under the reporting
date's terms for one quantity. It provides no evidence of a settlement or of an approved posting.

## Using the lookup and total

`quantityForClass(stockClassId, shares)` takes a known stock-class target and a nonnegative whole
quantity as `bigint`. For a warrant or other right, resolve the instrument's own target and share
quantity first. This lookup then expresses those shares in the same units used for stock. An unresolved
quantity retains its class and original amount where available, with a reason and the candidate
target when applicable.

`total` is `empty` for zero stock positions. It is `complete` only when all quantities are known,
all use a single reporting class and their exact sum fits the arithmetic limits. Otherwise it is
`unavailable`, with problem codes, the known basis classes and a count of unresolved quantities.
Rows retain their individual results. Show a company-wide percentage only with a complete, nonzero
denominator. For a wider view, `summarizeConversionBasis` accepts the stock rows' normalized quantities
and quantities from the same lookup. The caller tracks any instruments whose targets or share counts
remain unresolved and withholds the complete percentage when any required amount is missing.

The lookup caches successful and unresolved term decisions per visible source class. Each decision
examines only that class's rights and uses T62's indexed dated lookups. Unknown class IDs do not
enlarge the cache. Normalization visits each position once, and summarization scans the resulting
quantities with no class-pair enumeration. The total groups exact equivalents by denominator and
reduces each group before computing their least common denominator, with a 4,096-digit work bound.
It reduces the final fraction before enforcing the 512-digit component limit. Both limits give the
same result for every order of the same quantities. Exceeding either limit makes the total
unavailable with `numeric-limit`. The existing OCF v1.2.1 collection and individual quantity limits
also apply.

The module loads under native Node 24, adds no dependencies, configuration or public package
exports, and uses the project's AGPL-3.0-or-later licence.
