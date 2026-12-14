# OCF v1 vesting conditions

T18 can call `resolveVestingConditions(snapshot, securityId)` in
`packages/equity/src/vesting-conditions.ts` for a security whose issuance names
`vesting_terms_id`. Supply the validated snapshot from `buildOcfIndex(records, asOf)` for the
same civil date used by the caller. The function uses the original issuance quantity and
identifiers, including the terms ID. It reads visible v1 start and event transactions for that
security only. Terms shared across securities do not share facts. Two visible transactions for the
same condition on one security are an error, even when their dates match.

The result contains three parts.

- `tranches` contains deterministic scheduled and recorded dates, including projections after
  `asOf`. Each entry carries the original condition ID and an `ExactValue` quantity. A recorded
  start or event also carries its transaction ID. Zero-share entries preserve timing and
  provenance. The caller can filter payment entries using `date <= asOf` and positive quantity.
- `unresolved` contains one entry per condition awaiting its own record or a prerequisite.
  A record already visible for a blocked condition retains its transaction ID. These entries carry
  reserved quantities with no vesting date. They can change as records become visible, including
  their placement in the cumulative rounding sequence.
- `unallocatedQuantity` is the grant quantity left after dated and reserved quantities. Those
  three quantities add to the original grant. The caller decides how to represent this balance
  when reconciling with materialized dates, accelerations, cancellations or termination in T18.

## Time and prerequisites

Dependencies are the v1 `next_condition_ids` links and the explicit relative anchors checked by
T15. Every predecessor must complete. A recurring predecessor completes on its final installment.
An absent or blocked start or event leaves its dependents unresolved. Fixed dates and recorded
dates must be on or after issuance and all known prerequisite dates, including dates inherited
through unresolved conditions. A relative occurrence uses the completion date of its explicit
anchor. Its first payable installment must satisfy the same date ordering, even when another
prerequisite is unresolved. A blocked condition with a fixed date keeps that date in the timing
calculation. Timing validation propagates an earliest and a latest possible date through prerequisites.
Fixed and recorded descendants can narrow the latest date of an unrecorded anchor, including
through intervening events and relative schedules. The first payable installment must fall on
or after every prerequisite, and the final installment must fit the completion range. The
resolver rejects empty ranges. A condition awaiting evidence remains unresolved even if its
range contains a single date. For a monthly rule that uses an unrecorded start's day of month,
each trial uses one shared day across all branches and restricts the start to actual occurrences
of that day. Dates are civil dates in the four-digit year range,
with UTC used for calendar arithmetic. Days add elapsed calendar days. Months advance from the original anchor month by
`length × installment`, then apply the specified day and clamp to the end of the target month.
`VESTING_START_DAY_OR_LAST_DAY_OF_MONTH` requires exactly one `VESTING_START_DATE` condition in the
entire graph. That condition must be a prerequisite of the relative condition, directly or through
other conditions. The rule uses the recorded start's day even when the relative anchor differs. A
zero-length period can occur once. A cliff at installment two or later combines the first
installments through the cliff on its scheduled date.

Amounts are allocated in civil date order. On the same date, the ordered `next_condition_ids`
lists supply sibling priority among installments on that date, including nonadjacent siblings.
Completion of a prerequisite takes precedence over sibling priority. The resolver first tries
each list's adjacent preferences, which imply the full order when they can coexist. When a cycle
occurs, the resolver groups installments connected by same-day prerequisites and adjacent
preferences. It considers all earlier-to-later sibling pairs only in groups with a cycle, using
prerequisite order for the earlier sibling and declared list order for competing preferences. It
retains each pair that can coexist with the required order and preferences it already kept. The
final ordering breaks ties across all groups by visiting independent roots by opaque ID and
following their declared links.
Unresolved conditions are reserved after dated installments in prerequisite order.

## Exact allocation

Each condition specifies either a fixed quantity or a ratio of the original grant. A remainder
ratio uses the balance after prior allocations. Every other paying condition must precede or
follow a remainder in the graph so that open branches cannot change that balance. At a remainder,
cumulative rounding starts from the allocated balance. The remainder's quantity is established
once and divided across its installments.

- `FRACTIONAL` preserves exact ratios.
- `CUMULATIVE_ROUNDING` uses nearest whole share with half ties up.
  `CUMULATIVE_ROUND_DOWN` floors. Each installment receives the difference between successive
  rounded cumulative amounts, carrying residuals across conditions.
- The four front- and back-loaded modes divide each integral condition quantity by its frequency
  and place the whole-share residual at the beginning or end. The single-tranche modes put the
  entire residual on the first or last installment.

For example, the pinned allocation schema divides 18 shares across four installments as
5/4/5/4 with cumulative rounding, 4/5/4/5 with cumulative round down, or four exact 4.5-share
installments with fractional allocation. A cliff at installment two combines the first two
amounts. Ten shares divided among three equal conditions under cumulative round down produce
3, 3 and 4 shares. If only a third has vested from 10 shares, a final full remainder pays 7
after the initial whole-share payment of 3.

## Bounds and errors

The function returns `{ ok: false, code, message }` for unsupported terms, duplicate facts,
impossible dates, inverted or excessive ratios, fractional quantities incompatible with whole-share
allocation, over-allocation, or ambiguous remainder bases. T15 rejects malformed references,
cycles, and schema errors before this function runs. The resolver checks at most 10,000 nominal
installments per security, including cliff installments and unresolved occurrences, with at most
100,000 traversed edges in the additional ancestry checks. The date-range pass uses a separate
budget of 100,000 condition and prerequisite visits across forward and backward passes and up to
31 unknown start-day trials. Bounds on relative dates use binary searches over four-digit civil
dates. A graph requiring more visits to converge is unsupported. The same-day ordering pass
allows 100,000 visits across dates for installment comparisons, sibling pairs, and traversal for
grouping and conflict resolution. Dense conflict groups can exceed this budget. T02 bounds exact
arithmetic.
Unsupported timing and calculation limits return errors without a partial result.

This is an internal API using the existing pinned OCF v1.2.1 schemas and exact arithmetic.
There are no new dependencies, configuration keys or package exports. The module and tests use
the repository's AGPL-3.0-or-later license.
