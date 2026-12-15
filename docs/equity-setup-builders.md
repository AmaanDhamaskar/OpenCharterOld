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
| `VESTING_TERMS`                                                                         | Explicit OCF v2 statements with consecutive orders starting at one and decimal percentages. Supports scheduled, named milestone and event-gated scheduled statements, with optional explicitly recorded cliffs and day-of-month choices.                              |
| `VALUATION`                                                                             | A 409A type, class ID, civil effective date and amount with currency for price per share. Provider and approval dates are optional.                                                                                                                                   |
| `TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT`, `TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT` | Date, target issuer or class, and new explicit share authorization as a decimal string. Approval dates are optional.                                                                                                                                                  |
| `TX_STOCK_PLAN_POOL_ADJUSTMENT`                                                         | Date, plan ID and replacement whole-share reserve. Approval dates are optional.                                                                                                                                                                                       |
| `CE_STAKEHOLDER_STATUS`, `CE_STAKEHOLDER_RELATIONSHIP`                                  | Date, stakeholder ID and explicit status or relationship change.                                                                                                                                                                                                      |

Initial issuer and class authorization accepts a nonnegative decimal, `NOT APPLICABLE` or
`UNLIMITED`. The issuer may omit an unknown authorization. Dates use `YYYY-MM-DD`.
Quantities, ratios, prices and percentages are bounded decimal strings. The builder
preserves their exact spelling, including plus signs, leading zeroes and trailing decimal
zeroes. Counts in v2 vesting schedules are bounded integers. Optional fields are omitted
when no value was entered. OCF v1 terms, imports, security issuance, and directory contact and
tax details are outside the setup form contract.

The builder checks schema validity with the pinned OCF v1.2.1 validators. It rejects
unknown fields, reused object and security IDs, incorrect reference types, duplicate
class selections, and dated changes before their target's effective date. Each stock
class can supply one ratio right per explicit target class. Issuer authorizations, class
authorizations, plan reserve adjustments and stakeholder status changes must have a
unique target and date within their type across the proposed batch and verified snapshot.
V2 vesting statements must allocate exactly 100 percent and pass the equity engine's
schedule, cliff and calendar checks. Grant replay checks the actual commencement date.
Setup errors contain a fixed `EquitySetupError.code` and message. For corrections, keep
the form values in its authorized server context.
The worker validates the full proposed ledger and applies the existing replay and posting checks.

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
