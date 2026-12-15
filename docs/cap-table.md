# Point-in-time cap tables

Call `buildCapTable(records, asOf, "include-available-reserves")` from
`@opencharter/equity/server`. Pass the OCF object array of one complete, approved
company ledger revision and an ISO civil date in `YYYY-MM-DD` form. The cutoff
includes the whole day. The OCF index checks structure and references across the
revision, and the dated engines check quantities and terms through the cutoff.
An issuer-only revision can yield an empty table. A missing issuer, malformed
revision, invalid date, invalid stock or instrument history, or unsupported
policy returns a fixed error. Recompute from the authorized revision for each
date. The calculation assumes that the caller has already authorized the
read, validated company scope, and loaded a complete revision. It has no
database, network, approval, or simulation effects.

## Views

- **Issued** shows gross historical issuances through the cutoff, grouped by
  recipient and class in units at the time of issuance. The count includes new
  stock issued on exercise, settlement or recorded conversion. It excludes
  movement balances, transfers, reissues and consolidations, which replace
  existing certificates. Later cancellations, repurchases and splits leave
  these historical counts intact. A share converted between classes appears
  as an original issuance in the old class and as a new issuance in the target
  class. Interpret this view as issuance activity. Use outstanding stock to
  measure current ownership.
- **Outstanding** shows the current lots from [stock replay](stock-replay.md)
  after splits and movements, including restricted stock. The issued and
  outstanding holder summaries show each class holding and its percentage of
  the corresponding class total. Each class summary shows the same holdings
  from the class direction, including an empty row for a visible class with
  zero shares. The cross-class `totalShares` and holder `shares` are counts
  of native units across the listed classes. Use normalized views for
  company-wide ownership percentages.
- **As-converted** expresses outstanding stock in the
  [dated reporting basis](conversion-basis.md). Prefer the exact equivalent
  for ownership display. The quantity retains the recorded mechanism and the
  rounded whole-share result for its individual position, where applicable.
  Group rows use the single overall equivalent denominator when all stock
  shares can be reconciled in the same reporting class.
- **Fully diluted** applies the
  [include-available-reserves policy](diluted-positions.md) to that same
  reporting basis. It includes outstanding stock, vested and unvested award
  balances, pending stock deliveries, exact warrant rights with known targets,
  and available plan reserves. The reserve bucket has a null holder ID. A
  null class ID identifies unresolved source allocation. Stock from recorded
  settlements enters once through current stock. Unpriced convertibles appear
  separately with their exact principal, currency and issuance source IDs.
  Outstanding principal contributes no assumed shares.

## Evidence and incomplete calculations

`stockClasses` reports the effective authorization, including `limited`,
`unlimited`, `unknown`, and `not-applicable`, with its source object ID.
`issuerAuthorization` uses the same states or is null when the issuer is
outside the cutoff. Stock view entries identify each issuance, its parent
transaction and the latest split when present. Reporting quantities carry the
conversion source in their mechanism. Group and position IDs can be joined to
`stakeholders` and `stockClasses`. IDs use code-unit ordering, with unresolved
or unallocated buckets last.

`plans`, `warrants`, `vesting`, and `financings` each carry their replay
result or a diagnostic. Use [stock vesting](stock-vesting.md) by security ID
for original evidence and current restrictions, including unresolved
allocation. It preserves the stock quantity from outstanding replay.
[`vesting.value.awards`](award-vesting-balances.md) reports the remaining
vested and unvested award balances, expired rights and pending or completed
settlements. The public API relies on approved OCF evidence in the supplied
revision. It infers no grant termination from stakeholder status.
[Financing evidence](completed-financings.md) retains recorded instruments,
investors, dates and amounts with the issuance and related transaction IDs.
Computed stock consideration is labeled separately from recorded money.

An incomplete reporting total has kind `unavailable`. Show the reasons and the
available individual amounts. A `knownTotal` is a subtotal of known
normalized amounts and can itself be unavailable. Percentages are null for
incomplete or zero denominators. If a supporting replay fails, show its
diagnostic alongside the stock evidence. A failure in plans, warrants, or
vesting also withholds complete dilution totals. If vesting fails, the award
amounts and pending movements checked by the instrument replay remain visible
in the incomplete diluted view. The engine uses one checked instrument replay,
one stock and award vesting reconciliation, bounded lineage and schedule
work, and one dated conversion basis.

## Rendering and access

The API returns read-only, JSON-compatible data. Share counts and computed
amounts use exact strings. Whole values use integer text and fractional
values use reduced `numerator/denominator` text. Percentages already use the
0–100 scale. For example, a returned percentage of `25/2` can be rendered as
`25/2%`. Render money using the returned amount and currency. Keep unknown
states visible and render a null percentage as unavailable. Users of the API
can display these values as text with their unit labels. A formatter that
needs rounded values belongs in equity so that clients can display the
supplied results directly.

The full table contains private company-wide evidence. Keep it on an
authorized server or worker path. For a stakeholder-only response, build the
table privately and project only the separately authorized fields for that
holder. Encode copied labels and source text for their output context.

This API adds no configuration or dependencies. It uses the repository's
Ajv 8.20.0 validation and pinned OCF v1.2.1 schemas under their original licence.
See [validation and schema licensing](decisions/0016-ocf-validation.md).
Application code is AGPL-3.0-or-later.
