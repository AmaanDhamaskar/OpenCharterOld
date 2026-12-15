# Build native Equity setup proposals

In T32 server code, call `buildEquitySetupProposal(ledger, input)` from
`apps/web/lib/equity/setup-builders`. Pass the complete server result of
[`readBoundEquityLedger`](equity-reading.md#carry-an-exact-grant-and-revision-into-a-web-operation)
as `ledger`. Start from the authenticated workspace company and actor. Use a continuation
to recheck the original selection when processing a confirmation. Supply the ledger result
directly from that reader. Keep scope, grant, revision and ledger rows in the authorized
server workflow.

The input is an ordered array of 1 to 64 setup records. The exported `EquitySetupRecord`
type describes the form contract. Use the OCF field names below and supply an explicit,
stable OCF `id` for each object and change record. A zero-revision ledger needs an issuer
in the batch. Later batches use the posted issuer. A reference uses the exact OCF ID in the
same batch or verified ledger. Order within the batch does not affect reference resolution.

| OCF tag                                                                                 | Input                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ISSUER`                                                                                | Legal name, civil formation date and country code, with optional DBA, one form of subdivision, and initial authorization.                                                                                                                                             |
| `STAKEHOLDER`                                                                           | Legal name and an explicit individual or institution choice. Optional first and last names, issuer label, status and relationships are supported.                                                                                                                     |
| `STOCK_CLASS`                                                                           | Name, common or preferred, ID prefix, initial authorization, votes per share and seniority. Optional prices, preferences, approval dates and ratio conversion rights are supported. For a conversion right, supply a target class or explicitly allow a future class. |
| `STOCK_PLAN`                                                                            | Name, initial whole-share reserve and a nonempty `stock_class_ids` array. Approval dates and cancellation behavior are optional.                                                                                                                                      |
| `VESTING_TERMS`                                                                         | OCF v1 conditions for restricted stock, or OCF v2 statements for reusable option templates. Supply exactly one shape.                                                                                                                                                 |
| `VALUATION`                                                                             | A 409A type, class ID, civil effective date and amount with currency for price per share. Provider and approval dates are optional.                                                                                                                                   |
| `TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT`, `TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT` | Date, target issuer or class, and new explicit share authorization as a decimal string. Approval dates are optional.                                                                                                                                                  |
| `TX_STOCK_PLAN_POOL_ADJUSTMENT`                                                         | Date, plan ID and replacement whole-share reserve. Approval dates are optional.                                                                                                                                                                                       |
| `CE_STAKEHOLDER_STATUS`, `CE_STAKEHOLDER_RELATIONSHIP`                                  | Date, stakeholder ID and explicit status or relationship change.                                                                                                                                                                                                      |

Initial issuer and class authorization accepts a nonnegative decimal, `NOT APPLICABLE` or
`UNLIMITED`. The issuer may omit an unknown authorization. Dates use `YYYY-MM-DD`.
Quantities, ratios, prices and percentages are bounded decimal strings. The builder
preserves their exact spelling, including plus signs, leading zeroes and trailing decimal
zeroes. Counts in v2 vesting schedules are bounded integers. Optional fields are omitted
when no value was entered. The setup contract covers native objects and changes.
Use the issuance builder for securities and the import workflow for existing OCF files.

The builder checks schema validity with the pinned OCF v1.2.1 validators. It rejects
unknown fields, reused object and security IDs, incorrect reference types, duplicate
class selections, and dated changes before their target's effective date. Each stock
class can supply one ratio right per explicit target class. Issuer authorizations, class
authorizations, plan reserve adjustments and stakeholder status changes must have a
unique target and date within their type across the proposed batch and verified snapshot.
Setup errors contain a fixed `EquitySetupError.code` and message. For corrections, keep
the form values in its authorized server context.
The worker validates the full proposed ledger and applies the existing replay and posting checks.

## Set up vesting terms for T32 and T33

For a restricted stock schedule, supply a native v1 `VESTING_TERMS` record with `name`,
`description`, an explicit pinned `allocation_type` and 2 to 32 `vesting_conditions`.
Include one `VESTING_START_DATE` condition and one or more
`VESTING_SCHEDULE_RELATIVE` or `VESTING_SCHEDULE_ABSOLUTE` conditions. Each condition
has a stable ID, an ordered `next_condition_ids` array and either a fixed `quantity`
or an exact `portion` numerator and denominator. An explicit `remainder` flag on a
portion is preserved. Nonfractional allocation modes require whole fixed quantities.

A relative trigger supplies a condition ID and an explicit `DAYS` or `MONTHS` period.
Lengths and occurrence counts are bounded at 1,000. A zero length can occur once.
Monthly periods require a pinned day-of-month choice. A `cliff_installment` of two
or later combines the first installments on the cliff date, then the later installments
vest on their own dates. Use a number within the occurrence count. The builder rejects
conditions with missing references, duplicate IDs or cycles, and unsupported triggers.
The relative length times its occurrence count can be at most 119,999 months for a
monthly period. Each terms record can have at most 10,000 nominal installments,
including one each for the vesting start and absolute conditions, and every occurrence
of a relative condition before cliff consolidation.

A monthly condition using `VESTING_START_DAY_OR_LAST_DAY_OF_MONTH` needs a
dependency path from the start condition. A condition with a positive remainder
portion needs a dependency path to or from every other condition with a positive
quantity or portion. Both `next_condition_ids` and relative anchors form dependency
edges. The equity engine checks that all dependencies can be satisfied on the
supported calendar before setup emits proposal bytes. A fixed successor must allow
enough time for a relative prerequisite to finish. Two 20-day installments anchored
on June 30 complete on August 9, so a July 31 successor is too early. Unrecorded
vesting starts remain unresolved until a grant supplies the relevant dates. The
OCF bytes retain the condition order and each priority list exactly as entered.

For a reusable v2 option template, supply ordered `statements` with consecutive orders
starting at one. Supported choices include scheduled, milestone and event-gated
scheduled statements, with explicit cliffs and day-of-month choices where applicable.
The statements must allocate exactly 100 percent and pass the equity engine's schedule,
cliff and calendar checks.

T32 stages the chosen shape with the setup proposal. T33 selects posted v1 terms by
`vesting_terms_id` for a restricted stock award. To record commencement, supply a
separate native `TX_VESTING_START` transaction with the issued `security_id`, the
start condition's `vesting_condition_id` and the evidenced civil date. For a v2
option, T33 supplies `vesting_template_id` and `vesting_start_date` on the issuance.
Keep document and approval versions bound as described in the
[issuance handoff](equity-issuance-builders.md). T69 validates the complete proposed
ledger and applies the actual grant quantity, dates and evidence during replay.

## Confirm and stage the exact source

When a stakeholder comes from the company directory, resolve and authorize that selection
against the current company on the server. Deliberately choose the OCF name fields and
assign an OCF object ID. Directory and database row IDs have separate meanings from OCF
identifiers. Revalidate directory selections as part of confirmation.

The builder returns `{ kind: "native", bytes }`. The bytes are UTF-8 for one compact JSON
array, with the supplied batch and nested list order and the setup contract's field order.
Use the same bytes both to prepare the preview and to submit. Keep those bytes together
with the verified selection, stable submission UUID and exact authorized evidence choices.
If edits or a changed selection alter that preview, get a new explicit confirmation. Once the
user confirms, pass the source, original selection, submission UUID and evidence to
[`submitEquityProposal`](equity-submission.md). T77 rechecks the exact grant and revision.
The resulting receipt records a proposal for human review. Keep these inputs out of URLs
and logs.

The builders use Node.js 24, Zod 4.6.7 (MIT), `server-only` 0.0.1 (MIT) and the existing
[pinned OCF validation stack](decisions/0016-ocf-validation.md). The vendored schemas use
the Schema and Documentation License. Application code is AGPL-3.0-or-later. There are
no new dependencies or configuration settings.
