# Dated agent ledger answers

The internal Node skill `answerLedger` accepts an issued agent run grant, a cap table
tool call, a server-selected question and revision, and a trusted Equity reader.
The existing `read_cap_table` call accepts an optional civil date. The skill uses the
server-selected date when the call omits it. Replay includes the entire selected day.

Use the company, user and exact membership from the authorized run. Resolve the
question and any holder or class ID through trusted interaction context before
invoking the skill. The four question kinds are outstanding shares, fully diluted
shares, outstanding shares for one holder and outstanding shares for one class.
The adapter pins the complete ledger with the [bound Equity reader](equity-reading.md),
checks the original session and live authority, and returns its verified selection,
snapshot and requested cutoff. The returned membership version must match the run
through all six fractional digits. Changed revision, missing authority, partial
read or failed verification withholds the result.

The skill returns exact strings supplied by [the cap table engine](cap-table.md).
Outstanding counts are native shares. Fully diluted counts use the engine's
common-equivalent reporting basis when present and include available reserves.
Unpriced convertibles contribute no assumed shares. An issuer-only ledger can
prove zero outstanding and fully diluted shares. A verified stakeholder with
no outstanding positions has zero outstanding shares. An unknown holder, an
empty revision, an unavailable dilution total and excess or unbound evidence
produce an incomplete result with no amount.

Each evidence bundle binds the company, snapshot revision and cutoff to ordered,
immutable row references with OCF ID, object type, posting revision and position.
Lines marked `answer` come from the engine's sources for the selected amount, the
issuer or the identified subject and reporting basis. Lines marked `replay` carry
the remaining input, including earlier transfers, cancellations and repurchases.
The skill checks whether records visible at the cutoff reproduce the answer in
Equity. If they do not, it cites the full verified revision because Equity checks
references before applying the date. Later rows in that bundle support validation
and the same inclusive cutoff still applies to the calculation. Evidence contains
up to 128 lines under the existing ledger read limits. ID lengths are capped for
returned row and OCF IDs. A read that needs more evidence returns incomplete.

Keep evidence on the authorized server path and resolve the immutable row references
under the same tenant scope. Optional display names are copied into a separate,
untrusted presentation field with a 200-code-unit limit. Render those names as text
and keep them out of instructions, dispatch and identity selection. The skill
requires no configuration, model or new dependencies. It uses the existing Core
and Equity workspace packages under AGPL-3.0-or-later and Zod 4.6.7 under MIT.
The existing Equity validation uses the
[pinned OCF schemas and their original licence](decisions/0016-ocf-validation.md).
