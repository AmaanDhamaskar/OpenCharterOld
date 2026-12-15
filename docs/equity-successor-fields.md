# Stock results and retained balances

Mount `SuccessorFields` inside the lifecycle event form from
`apps/web/components/equity/successor-fields`. It renders a resulting stock
issuance when `includeResult` is true. Set `allowBalance` for operations that can
leave a separate retained stock lot. The user can enable the balance independently,
including for a stock cancellation or repurchase that has no resulting stock.
The balance starts unchecked unless the caller has an existing explicit choice
to restore via `initialIncludeBalance`. Remount when changing the source or
event type to clear the prior event's entries.

Pass the event's effective civil date as `eventDate`. The fields display it and
the parser applies it to every issuance. The stock controls take no separate
date. Each issuance needs a new object ID, new security ID and certificate ID,
a holder and class, a positive whole-share quantity, a nonnegative per-share
price and a three-letter currency. Enter quantities and prices as text with up
to ten decimal places. The parser preserves exact decimal strings, including
trailing zeroes. A stock legend, plan, vesting terms, issuance type and each
jurisdiction and description pair for a securities law exemption are explicit
choices. Use the multiline description field to enter exemption clauses with
line breaks. The parser converts multipart CRLF line endings to LF before
applying the 4,096 UTF-16 code unit description limit. The required OCF legend
and exemption arrays can be empty. Unselected optional fields are omitted.

Supply holder, class, legend, plan and vesting choices as arrays of unique
`{ id, label }` items from the authorized ledger revision. Use empty arrays
where no choices apply. The displayed identifiers escape whitespace and
non-ASCII characters so identical names and unusual identifiers can be
distinguished. Legend checkbox names use a shared encoding that survives
multipart submission. The parser restores the exact authorized IDs. Keep
every selected field available in the matching authorized choice set on
submission.

On the server, call `parseSuccessorFields(form, context)` from
`apps/web/lib/equity/successor-fields`. Pass a `FormData` containing every entry
whose name starts with `stock.`, in its original multiplicity. T34 owns the
remaining form entries. Derive the same mode and choice context server-side
from the validated event and authorized ledger selection. Verify that the
event date is the same date used to construct the draft. Unknown, duplicated,
missing or unauthorized fields fail with `invalid_stock_fields`. Object IDs
and security IDs must be distinct across both lots. The parser accepts at
most 407 fields, 256 Ki UTF-16 code units of names and values, 32
exemptions per lot and 128 legends per lot. In a successful result, use
`results: [result]` for an event with resulting stock and `balance` for an event
with a retained lot, omitting either field when absent. Pass that event to
`prepareNativeLifecycle` for ledger reference, amount, evidence and replay
checks. T34 retains the bound selection, confirms the exact effects and sends
the proposal through the existing approval path.
[Lifecycle builders](equity-lifecycle-builders.md)

These controls cover a single resulting stock issuance and one stock balance.
Use the advanced input T34 owns for split distributions, successor awards,
warrants, convertible principal, explicit vesting tranches, numbered shares,
cost basis, approval dates, comments or separate issuance consideration.
The server performs no share arithmetic and requires no new configuration.
The implementation uses existing React 19.3.1 (MIT), Zod 4.6.7 (MIT),
`server-only` 0.0.1 (MIT) and the OCF v1.2.1 Schema and Documentation License.
Application code remains AGPL-3.0-or-later.
[Schema validation](decisions/0016-ocf-validation.md)
