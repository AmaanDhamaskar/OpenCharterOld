# Option grant valuation evidence

`checkGrantValuations(snapshot)` in `packages/equity/src/grant-valuations.ts` reads the validated
[T15 snapshot](ocf-references.md) for one authorized ledger revision. T21 can pass
`replayInstruments(records, asOf).value.stock.history.snapshot` after successful
[T17 replay](instrument-replay.md). A caller with raw records can build the T15 snapshot directly and
handle its validation result before calling. This path also reports unresolved class evidence when
T17 rejects an award whose plan names a class that was unavailable on the grant date.

The result has one entry per original OCF `OPTION`, `OPTION_ISO` or `OPTION_NSO` issued on or before
the snapshot cutoff, in date and OCF object ID order. Both compensation issuance aliases are
supported. The T15 result-parent links identify transfer recipients and replacement balances. Later
expiration, cancellation or exercise leaves the original grant in the historical check. The OCF
issuance date anchors the check. The result carries the grant's transaction and security IDs, grant
date, calendar window start, class and class source when known, and plan ID when recorded.

An explicit grant class takes precedence. A plan can supply a class when its legacy class field or
single-class list names exactly one. A plan with several eligible classes leaves the grant's class
unresolved. The class must be visible on the grant date under the
[T62 date rule](class-history.md). T15 checks issuer formation and rejects a future class referenced
directly by a transaction. The valuation's class must match exactly.

## Calendar and evidence

The window includes both the grant date and the same month and day of the prior calendar year.
February 29 uses February 28 in the prior year. At the minimum representable year, the window
starts at `0000-01-01`. Dates are OCF civil dates with no time-of-day ordering. The valuation
effective date must be inside this window to count as current. The valuation's own recorded OCF
board approval date must also be on or before the grant date. An earlier board approval never
moves a valuation's effective date. A stockholder approval field and a grant's approval fields
supply no valuation board evidence.

| Status | Reason | Evidence selected |
| --- | --- | --- |
| `current` | `dated-board-approval` | Latest effective class-matched 409A within the window with dated board approval by the grant date. |
| `unconfirmed` | `board-approval-missing` or `board-approval-after-grant` | Latest class-matched 409A effective by the grant date when an in-window valuation lacks timely board evidence, or when the available older records all lack timely board evidence. |
| `stale` | `outside-lookback` | Latest effective class-matched 409A with dated board approval by the grant date, when all effective class-matched valuations precede the window. |
| `missing` | `no-effective-class-409a` | No class-matched 409A effective by the grant date. |
| `unconfirmed` | `unknown-grant-class`, `ambiguous-plan-class` or `class-not-visible` | The available grant or plan fields cannot establish a visible class for this check. |

Selected valuations carry their OCF ID, effective date, recorded board approval date if present and
the number of candidates in the selected evidence set with the same effective date. The lowest
OCF ID is the reproducible representative on a tie. The tie selection supports an existence check
only. It makes no choice of valuation price or authorization. Future effective dates cannot provide
grant evidence. Use the ledger revision that was available at the time for questions about when
these records became known.

The lookup indexes valuations by class and advances through dated candidates as grant dates
increase. Each valuation is processed at most twice after sorting. The check uses linear working
space and the existing T05 aggregate limits. It returns a read-only finding and neither changes the
ledger nor grants permission to act. Material events after a valuation, supporting documents,
transaction consent and legal sufficiency are separate reviews. M6 covers material-event review.

The [calendar golden](../packages/equity/test/golden/grant-valuations.json) records the anniversary,
leap-day and delayed approval expectations. There are no changes to public exports, configuration
or dependencies. The module uses the existing Ajv 8.20.0 validation and the
[OCF v1.2.1 pin and licensing](decisions/0016-ocf-validation.md). The application code is
AGPL-3.0-or-later.
