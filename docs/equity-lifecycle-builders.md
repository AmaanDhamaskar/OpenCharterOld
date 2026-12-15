# Native Equity lifecycle builders

T34 calls `prepareNativeLifecycle(ledger, dates, draftBytes)` in
`apps/web/lib/equity/lifecycle-builders`. Supply the exact authorized
`readBoundEquityLedgerWithEvidence` snapshot, and retain its bound selection for
submission. Supply the trusted server workflow's civil cutoff as `dates.as_of`
and a whole-second UTC timestamp as `dates.generated_at`. The draft carries the
company ID and revision the user selected before confirmation.
[Bound ledger reads](equity-reading.md) · [Posting preview](equity-preview.md)

The draft is UTF-8 JSON with `companyId`, `revision`, `events` and `evidence`.
Drafts have a 256 KiB limit, with up to 32 events, 16 resulting issuances per event
and 256 evidence links. Event fields are OCF field names, plus `results` and
`balance` where supported. Enter decimal quantities and amounts as strings. The
builder constructs the OCF event followed by its resulting issuances and balance
issuance. It takes the event's result and balance references from those explicit
issuances. Each issuance carries the exact OCF object ID, security ID, holder,
date and applicable contractual fields. The event array must match replay order,
including dependency order on the same date. T69 applies existing dated replay
to the complete ledger plus all proposed objects at one comparison cutoff. The
builder rejects a same-day exercise or release paired with a cancellation or
transfer of the same award when either transaction is proposed. The award engine
can apply those operations in a different order from the displayed ledger order.

| Event | Required choices and results |
| --- | --- |
| Option exercise | Source, effective date, quantity and resulting stock. Replay keeps any unexercised shares on the award security ID. |
| Warrant exercise | Source, effective date, trigger and all resulting stock for the recorded exercise. |
| Transfer | Source, quantity or convertible principal, and all resulting issuances with the selected holders. Supply a balance issuance when the original holder retains units. |
| Cancellation | Source, quantity or convertible principal, and reason. Supply a balance issuance when units remain. |
| Stock repurchase | Source, quantity, price per share and any balance issuance. |
| Stock conversion | Source, quantity surrendered, all resulting stock and any balance issuance. Replay checks the dated class conversion terms. |
| Convertible conversion | Source, trigger, reason and all stock from the recorded closing. The builder supports full conversion. Enter the stock actually issued under the closing documents. |
| Vesting start | Security and explicit v1 vesting condition. |
| Vesting acceleration | Security, effective date, exact quantity and reason. |
| Plan pool adjustment | Plan, effective date and the resulting reserve authorized by the recorded amendment. Supply recorded approval dates when available. |

The builder rejects unsupported operations, including a partial warrant
exercise, partial convertible conversion and a replacement balance for an
option exercise. Replay checks successor identity, amounts and supported
continuity. Replay checks vesting for every resulting stock lot and every stock
lot with a proposed vesting start or acceleration at that event's effective
date. A later retirement cannot hide an unresolved allocation or a competing
schedule on stock that inherits vesting, including stock from an early exercise.
The builder rejects a proposed vesting start or acceleration on stock or an
award that an approved event retired on the same date. This applies to every
source of a consolidation and to exercises or releases that leave no award
balance. The rule uses the effective date and security ID.
Convertible replay verifies principal and stock links. When the selected OCF
trigger records a fixed amount, the exact sum of all resulting stock issuances
must equal that amount. The amount applies to a full conversion into one stock
class, which can be recorded as one or several issuances. Replay rejects partial
fixed-amount conversions and results spanning multiple classes as ambiguous.
A conversion using an elective date range must fall between its recorded dates,
including both endpoints. A conversion using a dated automatic trigger must
occur on the recorded trigger date. Enter the stock terms and quantities from
the closing documents. A plan pool adjustment records a new authorized reserve.
The preview provides the resulting commitment and available reserve. Ledger
check findings surface authorization exceptions, pool overdraws and missing
evidence for review.
A plan may have one pool adjustment per effective date across the approved ledger
and proposal.

## Evidence, confirmation and handoff

Provide an ordered array of evidence links with `transaction_id`, `kind`
(`instrument` or `consent`), `document_id` and `document_version_id`. Include
links for resulting issuances where available. Supply an empty array to show
missing evidence. Preview findings distinguish missing instruments, missing
corporate consents and missing posting approval. A malformed link or a link to
a transaction outside the batch fails preparation. The worker verifies access
to the exact vault versions before recording a proposal.
[Transaction evidence](equity-evidence.md)

Show the selected company and revision, each proposed OCF object and ordered
transaction, the exact before and after positions, and ledger check findings.
A failed preparation returns a fixed outcome for invalid input, a changed
selection, replay failure, conflicting plan adjustment, inconsistent event
order, a convertible trigger date mismatch or unsupported vesting.
Treat the returned preview as read-only. After the user confirms the displayed
proposal, T34 calls `submitEquityProposal` with `kind: "native"`, the retained
selection, a submission UUID, and the returned `bytes` and `evidence`. Keep those
inputs together so the submission and any authorized retry refer to the same
reviewed content. T77 rechecks the grant and revision. The worker stages the
proposal for a separate human decision before any ledger posting.
[Proposal submission](equity-submission.md) · [Human decisions](equity-approvals.md)

The server-only builders use the existing Node.js 24 runtime, Zod 4.6.7 (MIT),
`server-only` 0.0.1 (MIT), and the pinned OCF v1.2.1 schemas under their existing
Schema and Documentation License. Application code remains AGPL-3.0-or-later.
This API requires no new configuration or dependencies.
[Schema provenance](decisions/0016-ocf-validation.md)
