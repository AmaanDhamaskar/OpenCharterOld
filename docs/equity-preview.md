# Equity posting preview

Use `previewEquityPosting(snapshot, input, exportDates)` from
`@opencharter/equity/server`. Supply the same authorized, complete
[T73 ledger snapshot and evidence](equity-reading.md#include-authorized-posted-evidence)
for all calculations. The snapshot includes each ordered row's source and
original OCF payload.

- During preparation, T27 passes `{ stage: "prepare", draft }`. Supply
  `companyId`, `expectedRevision`, `intent`, `source`, `objects`, `evidence`
  and `importContext` from the verified command and exact selected contents.
  For a native posting, supply `native` and a null import context. For an import
  at revision `"0"`, supply `external` and the context from `decodeOcfPackage`.
- For pending review, T29 passes `{ stage: "review", proposal }` with the
  result of `parsePendingEquityProposal` bound to the selected summary and
  independent verified grant.
- At execution, T27 passes `{ stage: "execute", proposal }` with the result of
  `parseApprovedEquityProposal` bound to the live verified admin grant,
  exact approval and expected digests. The preview rechecks both digests and
  the approval's proposal target. The worker still rechecks authority and
  commits through the [atomic posting operation](equity-posting.md).

Use explicit `as_of` and `generated_at` for export capacity. For a native
append after an import, use whole-second UTC `generated_at`. An initial
import uses its original manifest dates and comments. Both revisions use
one comparison date, returned as `asOf`. It is the latest recorded effective
or settlement date across the complete proposed ledger, also including
the original manifest's `as_of` for an initial import. Caller export dates
affect export capacity. This comparison checks all recorded history and
produces the same effects for the same ledger and proposal at preparation,
review and execution. The cumulative check reserves space for retained
comments after a native append to an import. [Capacity rules](equity-capacity.md)

A successful preview returns the expected and proposed revisions, the proposal
source and import context, the cumulative reader byte count, and the original
payload objects in storage order. Treat the inputs and returned payload
references as immutable. Added object IDs follow batch order. Proposed
transaction IDs follow deterministic replay order. Changes show exact before
and after values for affected securities, plans, authorization limits
and stock class conversions. `priorAsOf` equals `asOf` when a prior revision
exists and is null on the initial revision. A null side means the item is
absent in that revision.

`effects.stockClassConversions` shows each affected class's original and
current conversion rights and latest ratio adjustment, with target class
IDs, exact ratios, rounding, prices and source object IDs. The affected
outstanding stock, awards and fixed-quantity warrants in `effects.securities`
use the same reporting basis as the fully diluted cap table. Their
`conversion` shows the basis class, exact common-share equivalent, rounded
shares and conversion mechanism, or the reason that basis is unavailable.
`effects.plans` uses `availableStockClassId` and `availableConversion` for
available reserves with a single assigned class. The conversion is null for
shares already in the reporting class and when there is no eligible known
share quantity and class.

The comparison date includes every recorded award settlement date. Award
deliveries due on or before that date must have matching stock issuances.
Their equivalents appear under the resulting stock security IDs, and the
award reflects its remaining balance.

A prior warrant with an automatic settlement due on or before the comparison
date appears with status `settlement-unresolved` and its `settlementDate` when
the proposal closes that position. The proposed ledger still requires a
valid recorded resolution at the cutoff. Other warrant replay failures
remain hard errors in both revisions. The result also carries the complete
recorded financing view and an ordered transaction evidence list with exact
document and version pairs.

A failure returns a fixed code and message and may include a source OCF ID.
Schema, reference, capacity, replay and evidence identity failures prevent
a preview. The completed revision must produce a revalidated OCF export.
Transaction reconciliation covers posted and proposed rows. Show the
[T21 findings](ledger-checks.md), including active and historical exceptions,
alongside the effects. Missing instruments, corporate consents and pending
posting decisions each have distinct findings. Preparation has no request ID
to attach to a finding. A successful result carries no approval authority.

The existing Node.js 24 runtime and Ajv 8.20.0 and Zod 4.6.7 (MIT) are used
by the shared validation paths. The pinned OCF v1.2.1 schemas retain their
[original licence and provenance](decisions/0016-ocf-validation.md).
Application code remains AGPL-3.0-or-later. The server export adds no
configuration or dependencies.
