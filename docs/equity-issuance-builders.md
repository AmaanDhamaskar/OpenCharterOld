# Native Equity issuance builders

T33 server code calls `buildNativeIssuanceBytes(ledger, asOf, draftBytes)` in
`apps/web/lib/equity/issuance-builders`. Use the current authorized snapshot
from `readBoundEquityLedger` and an explicit civil date from the trusted server
workflow. Keep the selected company and revision from the original form in the
draft. The builder checks those values against the supplied snapshot. T33
rechecks authority through the bound ledger reader and passes the exact
selection to T77 for dispatch. [Ledger reads](equity-reading.md) · [Proposal submission](equity-submission.md)

## Draft fields

Encode the `NativeIssuanceDraft` object as UTF-8 JSON. Include `companyId`,
`revision`, `issuances` and `financings`. The draft can contain up to 128
issuances and 32 financing records within 256 KiB. An empty batch is invalid.
Each financing links at most 128 issuances. IDs have at most 256 characters,
and native text fields have at most 4,096. The builder preserves text spelling
and whitespace. Supply exact decimals as strings, whole share quantities and
Gregorian dates in `YYYY-MM-DD` form. Enter amounts with at most ten decimal
places. The issuance and financing dates must be effective through the supplied
civil date.

Each issuance needs an object `id`, a distinct `security_id`, a
`stakeholder_id`, a `custom_id`, an issuance `date` and a
`security_law_exemptions` array with up to 32 entries. Each entry requires
exactly two nonblank text fields, `description` and `jurisdiction`. Use `[]`
when there are no exemptions to record. The builder preserves the text and
entry order, including for v2 options. Select OCF IDs from the verified ledger.
Certificate text in `custom_id` has no reference authority. An issuer must
already exist. T15 checks identities, dates and relationships across the
retained ledger and the proposed objects.

| Issuance kind | Contract terms |
| --- | --- |
| `common`, `preferred` | Select a class of the corresponding type and supply the quantity, share price and legend IDs. Supply cost basis, plan or vesting terms when recorded. Common founder stock can carry `FOUNDERS_STOCK`. |
| `rsa` | Select the class and explicit vesting terms. The builder records a stock issuance marked `RSA`. |
| `option` | Select the class and applicable plan, and supply ISO, NSO or INTL, exercise price, early exercise choice, expiration or explicit null, and termination windows. Use legacy vesting terms or a v2 template with its start date when applicable. |
| `warrant` | Supply fixed whole shares, the existing target class, purchase and exercise prices, and one elective trigger at will or within an explicit date range. Supply expiration when the contract specifies it. |
| `safe` | Supply investment amount, seniority and explicit conversion rights. A capped SAFE requires its pre-money or post-money choice. Record the MFN choice and any applicable discount, exit multiple and capitalization terms. |
| `note` | Supply principal, seniority and explicit conversion rights. Record the interest periods and rates, payout, accrual convention and compounding. The supported day counts are Actual/365 and Actual/360. |

Option termination windows use whole periods from zero through 36,600 days,
1,200 months, or 100 years, with at most one window per termination reason.
The full window must fit through `9999-12-31` from the expiration date or, for
an option without expiration, from the issuance date. Replay checks the actual
termination date when termination evidence is recorded.

T109 produces v2 vesting templates for options. A stock or RSA
`vesting_terms_id` points to retained v1 condition terms. T15 verifies that each
vesting reference matches the version expected by its OCF field.

Convertible rights identify an existing class effective at issuance or an
explicit future-round target. The supported triggers are automatic on a date
or condition, and elective at will, within a date range or on a condition.
A valuation cap uses the currency of the principal. Inputs outside the
supported native terms, including 30/360 variants, estimated warrants and
unrecognized or additional fields, return a fixed error.

## Completed financing and review

Supply the financing ID, name, civil closing date and ordered `issuance_ids`.
The IDs refer to issuance objects in this draft or the verified revision.
An issuance must already be effective on the financing date. T85 resolves each
recorded investor, instrument type and amount from the issuance. Stock stores
explicit unit price, quantity and any recorded consideration text. T85 can
display value at the recorded unit price separately from recorded amounts.
[Completed financing read model](completed-financings.md)

The builder returns an ordered JSON array as T77 native source bytes. Keep
the bytes with the original T77 submission identity and exact evidence
selections. For each issuance transaction ID, T33 can bind an `instrument`
link and a separate `consent` link, each with a vault document ID and immutable
version ID. Show missing instrument and corporate consent evidence separately.
The admin's posting decision goes through the recorded approval path.
T69 provides authoritative full-ledger replay, capacity and evidence
validation for preview and execution. A built draft is ready to request
review. [Transaction evidence](equity-transaction-sources.md) · [Approval flow](equity-approvals.md)

`EquityIssuanceError` carries a fixed `invalid_input`, `changed` or
`invalid_references` code and message. The caller can request corrected terms or
a refreshed ledger selection without logging the draft or the ledger.

This server module uses the existing Node.js 24 runtime, Zod 4.6.7 and
`server-only` 0.0.1 (MIT), and the pinned OCF v1.2.1 validators. The schemas
retain their Schema and Documentation License. Application code uses
AGPL-3.0-or-later. There are no configuration or dependency changes.
[Equity boundaries](decisions/0013-equity-boundaries.md)
