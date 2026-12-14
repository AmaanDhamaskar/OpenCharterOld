# Dated vesting replay

`replayVesting(snapshot, securityId, options?)` in
`packages/equity/src/vesting-replay.ts` calculates the vesting of the original issuance
for stock or either OCF equity compensation alias. Pass the validated T15 snapshot from
`buildOcfIndex(records, asOf)`. The snapshot carries its inclusive civil cutoff. For a
different historical cutoff, build a snapshot for that date so only the evidence visible
then is used. The engine is deterministic and has no runtime configuration. This is an
internal contract with no package export or dependency changes.

## Scheduling and materialized rows

- Legacy `vesting_terms_id` uses [T64 condition resolution](vesting-conditions.md). Under
  the pinned OCF rules for stock and v1 compensation, explicit `vestings` take precedence
  over the legacy schedule. A row is a positive exact amount on a civil date. The total
  may be less than the issuance, with the remainder reported as unallocated.
- A `vesting_template_id` uses [T65 statement resolution](vesting-statements.md). If exact
  rows also exist, compare their aggregate per civil date with the dated projection at the
  effective cutoff before applying adjustments. Row order, splitting one day's amount into
  several rows and trailing decimal zeros are immaterial. Every resolved date's amount must
  be covered. Extra amounts can be checked when all positive pending portions share one
  unresolved event and the nominal dates of its installments and cliffs are known. The
  earliest extra date must be on or after issuance. A hypothetical firing on that date
  releases the largest possible amount there and leaves the amounts on later dates fixed
  by the template. Each day's extra amount must fit the resulting quantity
  for that day. The check takes linear time in the bounded rows and tranches after sorting.
  Extra amounts alongside multiple unresolved events or a positive contingent-start portion
  return `unsupported_pending_materialization`.
  Reconciliation returns `materialization: "pending"` while any positive share amount is
  unresolved. The template must agree exactly with the rows once all positive quantities
  resolve. Only recorded events and the contractual commencement date supply vesting evidence.
- Without terms or rows, the issuance vests on its issue date. Explicit or v2 commencement
  dates may describe vesting before issuance. The security enters the calculation on issuance.
- `shareScale` defaults to zero and accepts integer decimal scales from zero through ten.
  T65 uses cumulative floors at that scale, with the last tranche retaining the exact
  residual. Exact rows, their issued quantity and accelerations must fit the same scale.
  T64 retains its own OCF allocation policy. A declarative v1 `FRACTIONAL` schedule accepts
  exact decimal acceleration quantities within the arithmetic bounds. The other v1
  allocation policies use whole shares.

## Adjustments and result

For each security, visible OCF acceleration transactions move positive shares from the
earliest remaining dated tranche strictly after the acceleration. The engine follows T15
transaction order for accelerations on the same date and keeps the resolver's order for
same-day donors. An adjustment may use part of a tranche and any remainder keeps its
original date. Unresolved and unallocated shares are unavailable as donors. An acceleration
larger than the remaining dated balance returns an error. Each acceleration traces its
transaction and the original dates, quantities and sources of the shares it moved.
The evidence visible on the acceleration date determines its donors. Later evidence can
add earlier vesting while the already accelerated quantities remain charged to their
original dated sources. If a later resolution no longer contains enough shares at an
original date and source to honor the adjustment, replay returns `changed_acceleration_basis`.

To stop vesting, the trusted caller supplies `termination: { securityId, date, evidenceId,
reason? }` from a verified, authorized record for that issuance. OCF `CE_STAKEHOLDER_STATUS`
records describe the holder. To use one as evidence, the caller verifies the grant-specific
rule and the authority that makes it effective, and supplies the security-specific decision
as `evidenceId`. The replay validates the security, date and optional OCF exercise-window
reason, such as `INVOLUNTARY_WITH_CAUSE`. Effective vesting uses schedule evidence through the
termination date, including events and accelerations on that date. Later evidence leaves the
stopped balance and original acceleration donors unchanged. Vesting scheduled later stops
and a recorded acceleration after termination is an error.

The result carries source IDs, the original issued quantity, the effective dated tranches
and the unresolved and unallocated schedule quantities. Before a termination, future
dated entries remain in the projection. On or after it, later entries are excluded and
`stoppedQuantity` identifies the full unvested balance; unresolved and unallocated amounts
remain visible as schedule evidence and may be part of that stopped quantity.
`vestedQuantity` and `unvestedQuantity` always sum to the original issued quantity.
For T75, these are gross vesting results. Apply award consumption and exercise window
terms to calculate remaining rights, and use the vesting sources when tracking restrictions
from an early exercise.

Each issuance may contain at most 10,000 explicit vesting rows and use at most 10,000
visible acceleration transactions. Donor allocation advances through the dated schedule in
one pass per resolved schedule. The engine resolves at most eight prior evidence windows
alongside the final schedule, with one resolution for all accelerations between successive
start or event records. Schedule expansion and exact shares retain the documented T64,
T65 and T02 limits.
Input uses the pinned OCF validation and relationship index. This calculation performs no
ledger write, accesses no external service and handles no credentials.
