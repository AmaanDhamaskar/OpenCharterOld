# Enter convertible issuance terms

Mount one `ConvertibleFields` inside the T33 issuance form. Pass `kind="safe"`
or `kind="note"`, and pass `classChoices` as the current authorized stock
classes with unique `{ id, label }` entries. Each class option shows its label
and escaped ID. Keep the form values and available choices in the authorized
page and submission body. Key the component by the selected instrument family
and verified selection so switching either starts a fresh set of convertible terms.

## Enter terms from the instrument

Enter principal or investment as an exact positive decimal with up to ten
decimal places, plus a three-letter uppercase currency. Enter seniority as a
whole number from 1 (highest) to 2,147,483,647. Equal seniority means equal
priority. Enter rates, pro rata entitlement and discounts as decimal fractions
such as `0.15` for 15%. A cap uses the investment currency. A capped SAFE
requires pre-money or post-money timing.
A SAFE requires an explicit MFN choice. Note MFN is optional.

Enter one to eight ordered rights. Each right needs a trigger and either a
current stock class or future-round stock. The supported triggers are automatic
on a date or condition and elective at will, in a date range or on a condition.
Trigger conditions, trigger descriptions and capitalization definitions use
multiline fields. The parser restores multipart CRLF line breaks to the
textarea's LF line breaks before applying the 4,096 UTF-16-unit limit.
The OCF issuance preserves those line breaks and surrounding whitespace.
Optional terms also include an exit multiple with both parts and structured
capitalization rules with every inclusion choice selected.

For each note right, choose the day count, payout, accrual period and
compounding. Actual/365 and Actual/360 are supported. Choose zero to twelve
rate periods explicitly. Enter them in increasing start-date order without
overlap. An open-ended rate continues until the next period starts, if any.
Other conversion mechanisms and day counts, including 30/360, require a
different entry path.
[Native issuance builders](equity-issuance-builders.md)

## T33 handoff

Use a server POST or action and pass its `FormData` to the server-only
`parseConvertibleFields`. Pass the server-validated form family and IDs
from the current authorized class choices. The parser checks class membership
and validates the nested terms with the T111 schemas. The T111 builder still
checks the full draft against the verified ledger, including which classes are
effective on the issuance date.

```ts
const terms = parseConvertibleFields(formData, kind, authorizedClassIds);
const issuance = { ...commonIssuanceFields, ...terms };
const draft = { companyId, revision, issuances: [issuance], financings };
const bytes = buildNativeIssuanceBytes(
  ledger,
  asOf,
  new TextEncoder().encode(JSON.stringify(draft)),
);
```

The parser returns only `kind`, `investment_amount`, `seniority`, optional
`pro_rata` and `conversion_triggers`. Generated OCF trigger IDs use the
one-based right position within the issuance. Mount the component to produce
the field names. All its entries use the `convertible.` prefix, with zero-based
`right.<index>.` and nested `rate.<index>.` groups. Class values carry the
`class:` prefix followed by a quoted, escaped form of the exact ID. Spaces and
control characters are visible as escapes, so class identities stay distinct
in option text and through form submission. The parser consumes each
prefixed entry once and rejects duplicate, unknown, inactive and file entries.
Other T33 fields can share the same form. Parsing is bounded by 2,048 total
entries, 600 convertible entries and 256 KiB of submitted convertible key
and value bytes. Convertible values have a 4,096 UTF-16-unit limit. The three
multiline fields may occupy up to 8,192 units before CRLF normalization.

Surface the fixed `ConvertibleFieldsError` messages for `invalid_input` and
`invalid_selection`. Reload the authorized selection on a stale class error.
T33 provides the issuance identity, date, holder, exemptions and exact evidence,
and owns authenticated review and submission and their browser tests.
[Evidence selection](equity-evidence-picker.md) · [Proposal submission](equity-submission.md)

These fields use native HTML controls, the existing React 19.3.1 and Zod 4.6.7
(MIT), and `server-only` 0.0.1 (MIT). There are no dependency or configuration
changes. Application code remains AGPL-3.0-or-later. The pinned OCF v1.2.1
schemas retain their Schema and Documentation License.
