# OCF v2 vesting statements

`resolveVestingStatements(snapshot, securityId, shareScale = 0)` in
`packages/equity/src/vesting-statements.ts` is an internal entry for M2-T18. Pass the checked
snapshot from `buildOcfIndex(records, asOf)` for one authorized tenant and ledger revision, and
an OCF **security** ID. The snapshot supplies the grant, referenced terms and event transactions
visible through its inclusive cutoff. Both OCF equity-compensation issuance names are supported.
Earlier contractual start dates can produce pre-issuance schedule dates. T18 applies effective
holding and vesting cutoffs.

A successful resolution identifies the security, issuance, issuance date, terms and known
commencement date. Dated tranches carry an exact quantity, the statement's one-based `order`,
and the event and firing transaction IDs when applicable. The statement source is
identified by the template ID and statement order together. Tranches are sorted by civil date,
then statement order, with the original installment order retained on ties. Multiple
installments can share an effective date. Zero-quantity dated tranches are omitted.
`unresolved` reports one portion per pending statement in statement order. It includes its exact
quantity, source, any event evidence and either `contingent_start` or `missing_event`.
An unavailable start takes precedence when a hybrid statement is also waiting for its event.
The sum of dated and unresolved quantities equals the grant quantity. T18 owns reconciliation
with materialized vesting rows and applies termination and acceleration separately.
`pendingDateBounds` supplies the earliest possible date and exact amount for each positive
pending installment, along with its nominal date before applying the gate, its event ID and
the reason it is pending. A pure milestone has no nominal date. With a contingent start, the
bound covers the whole pending statement and has no nominal date. The recorded gate date is a
lower bound when present. A missing gate cannot occur before issuance under T15. A scheduled
statement with a contingent start and no gate has an undated bound. Only the resolved
tranches supply effective vesting dates.

## Dates and gates

- Statements use consecutive positions starting at 1. Each schedule starts at the prior
  schedule's nominal end or at the grant's `vesting_start_date` for the first schedule. Nominal
  ends add `occurrences × period` in civil days, calendar months or calendar years. A nominal
  month or year boundary uses the segment anchor's day, clamped to the target month. An
  adjusted installment can vest after a later statement's installment even when both schedules
  are ungated. For example, from January 10, 2024, one `LAST_DAY_OF_MONTH` installment vests
  February 29. The next one-day segment starts at the nominal end on February 10 and vests
  February 11. The returned tranches put the February 11 installment first.
- The monthly and yearly installment policy applies to the target month. The default
  `VESTING_START_DAY` uses the original grant commencement day, clamped to the target month's
  last day. `FIRST_DAY_OF_MONTH` and `LAST_DAY_OF_MONTH` use the calendar edges.
  `VESTING_START_DAY_MINUS_ONE` subtracts one civil day after clamping. With a zero-length
  monthly or yearly period, the policy applies to the segment anchor's month and the nominal
  end stays at the anchor. A zero-length daily period places installments at the anchor.
  Daily schedules accept an omitted or default day-of-month policy.
- A cliff adds its independent duration to the segment anchor using that duration's own unit
  and the nominal calendar rule. It assigns its stated percentage of the **grant**, within the
  statement's allocation. The cliff replaces installments on or before its date. The rest of
  the statement amount is divided equally across installments after the cliff. The cliff date
  must fit within the nominal segment or its final calendar installment. When no installments
  follow, the cliff must cover the whole statement.
- A pure milestone vests on its recorded firing date and consumes no schedule duration.
  A hybrid releases each installment, including a cliff, on the later of its scheduled date and
  the event's recorded firing date. Later statements keep their original time grid. Only a
  visible v2 firing for the same security and event can release a gate. One event can gate
  multiple statements. Multiple visible firing transactions for a single event and security
  return an error.
- The recognized contingent-start marker is `9999-12-31`. Scheduled and hybrid portions
  remain pending until the grant supplies a real commencement date. A pure milestone has no
  time grid and can release on its own recorded event for that grant.

## Allocation and limits

Statement percentages are decimal fractions from zero through one and must total exactly one.
Shares use T02 exact arithmetic. Specify the trusted decimal share scale (0 through 10) when
fractional share units are permitted. The issued quantity must be nonnegative and exactly
representable at that scale. Cumulative round-down applies in template order and then in
installment order within each statement. Each allocated tranche is the difference between the
rounded cumulative amounts through that tranche and through the prior tranche. The final
prefix covers the original quantity exactly. Rounding follows the template even when evidence
arrives later or gates change the order of effective vesting dates. This keeps the allocated
amounts stable across snapshots. Pending portions aggregate the same rounded statement amount.

Expansion consumes one slot per milestone, scheduled occurrence and cliff, including pending
statements. A single grant may use 10,000 slots. Durations and output dates are bounded to the
four-digit civil calendar. Before returning contingent portions, the resolver requires one
possible commencement that satisfies every scheduled statement in order. It applies the same
nominal advances, adjusted installment dates and independent cliff rules as for a known start.
Each candidate checks the nominal end, the adjusted first and last installments, and the
cliff if present. Within a segment the installments are nondecreasing, so those endpoints
bound every installment and the last determines whether any follow the cliff. A twelve-month
duration and a one-year duration use the same calendar rules.

Candidate dates run from `0000-01-01` through `0400-01-01` because Gregorian date rules
repeat every 400 years. Moving a candidate earlier by complete cycles preserves its calendar
and cliff comparisons and gives it at least as much room before `9999-12-31`. The extra
day covers the `0000-01-01` case where a minus-one installment can cross the lower bound.
The search stops when a candidate fits, when a nominal advance exceeds the calendar and can
only stay the same or advance for later starts, or when it uses 1,000,000 segment checks.
This limit applies separately from the expansion slots. A search that exhausts the work
budget returns `calculation_limit`. A feasible candidate establishes that the schedule can
remain pending until a real start is supplied. Failure returns a fixed code and message
without the input contents or partial output.

The resolver operates on T15's validated snapshot and adds semantic validation for allocation,
calendar terms and work bounds. It performs no I/O and makes no changes to the snapshot or
ledger. OCF stays at v1.2.1, including its alpha v2 statement shapes. The package remains
AGPL-3.0-or-later and uses the existing dependency pins and schema licence. See
[decision 0016](decisions/0016-ocf-validation.md).
