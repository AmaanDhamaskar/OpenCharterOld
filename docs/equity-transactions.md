# Equity transaction proposals

## Issuance

A company administrator or a member with Equity access can open
`/equity/issuance` and propose common or preferred stock, a stock option, a
restricted stock award, a warrant, a SAFE, or a convertible note. Select
posted stakeholders, stock classes and applicable plans or vesting records.
Selections include record identities so duplicate names remain distinguishable.
Common and preferred stock can include cost basis, a founder-stock designation,
and posted OCF v1 vesting conditions. Restricted stock requires v1 conditions.
For options, select posted v1 conditions or a v2 template. A v2 option template
requires a vesting start date.

Enter shares and prices as exact decimal text. Select SAFE and note terms
from the signed instrument, including conversion conditions and any applicable
note interest terms. Enter each recorded securities law exemption with its
jurisdiction and exact description when applicable. The instrument reference identifies the instrument in
company records. The application assigns the transaction and security IDs.

Choose the instrument and the corporate consent independently from eligible
Equity document versions. The catalog must load before preview. Retry a failed
read to see the available versions. Review identifies each selected document and version
by ID and flags each missing link. The administrator’s posting decision
authorizes entering the record. Corporate consent is recorded as separate
evidence. Preview, then submit the exact proposal for administrator review.

For a completed financing, link the proposed stock issuance, warrant, SAFE or
note, or record a financing for previously posted instruments. Each linked
issuance supplies its recorded investor, issuance date and exact amounts, and
can be linked to more than one financing. The financing has its own name and completed date. The proposal records
completed activity and initiates no closing, signing or payment.

If the submission acknowledgement is lost, retry from the confirmation
screen to use the same submission ID. On returning to issuance, check the
stored submission reference. You can start a separate draft and keep that
reference in the same tab for later status checks. Submitting the separate
draft leaves the earlier reference available. A confirmed receipt identifies
the request and its current state.

No configuration, public APIs or dependencies changed. Application code
remains AGPL-3.0-or-later. The existing pinned OCF schemas retain their
[separate licence](decisions/0014-ocf-reference.md#distribution-terms).

## Security, vesting and plan changes

At `/equity/changes`, administrators and Equity-scoped members can propose an
exercise, transfer, cancellation, repurchase, conversion, vesting start or
acceleration, or a plan reserve adjustment. Choose the source security or plan
and enter the effective date and recorded terms. The selected revision supplies
the source identifiers, eligible triggers and vesting conditions. The replay
checks the source at the effective date, including earlier activity on that date.

Enter one stock result and any retained stock by their exact certificate and OCF
identifiers. Enter the retained lot explicitly for supported partial transfers
and retirements. Option exercises leave the remaining award on its original
security ID. For split distributions or issued securities other than stock,
select the advanced input. Enter a JSON object with `results` (the complete
resulting OCF issuance objects) when required, `balance` (a complete retained OCF
issuance) where applicable, and `capitalization_definition` for a convertible
closing that specifies it. A full cancellation in advanced mode can use an empty
object. Use the effective date on the issuance objects and copy quantities,
prices and principal as decimal strings from the recorded instruments. Replay
rejects unsupported partial settlements and ambiguous fixed conversion
entitlements. [Lifecycle validation](equity-lifecycle-builders.md)

Wait for the authorized evidence catalog to load and retry a failed read.
Choose the instrument and corporate consent versions independently. When those
same versions also cover the resulting and retained issuances, explicitly apply
them to those issuances. To select different versions or mark evidence missing
for an individual issuance, add an evidence entry and select it by OCF object
ID. The selector and preview escape whitespace and other special characters
in IDs so closely matching issuances remain distinguishable. Review shows each
transaction's links or missing evidence, the exact OCF records in the batch,
comparison date, before and after positions and ledger findings.

Confirm the proposal for an administrator to approve and post or reject in
`/equity/review`. If the acknowledgment is lost, retry the same submission
or look up its status by its saved reference. Starting a separate draft keeps
the earlier reference in the tab for a later lookup.
[Human decisions](equity-approvals.md) · [Proposal recovery](equity-submission.md)

The changes route uses the existing Node.js 24 runtime, React 19.3.1 and Zod
4.6.7 (MIT) and the existing OCF v1.2.1 schemas and their separate licence.
The route adds no configuration, public API or dependency.
