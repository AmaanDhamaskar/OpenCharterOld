# Reconcile transaction evidence

T21 and T69 can use `reconcileTransactionEvidence(snapshot, proposal?)` from
`packages/equity/src/transaction-evidence.ts`. Pass the full
[T73 ledger snapshot with posted evidence](equity-reading.md#include-authorized-posted-evidence).
For a preview, also pass the exact ordered batch and evidence from a verified T60
pending or approved proposal. Verify the same complete payload collection with T15
or T82 before using the join. For T15, keep the original input order instead of
passing the index's cutoff-filtered records or replay order.

The join checks stored row positions and both transaction identifiers against the
ordered T73 entries. Every stored transaction needs an explicit evidence entry,
including when both links are null. A proposal must match the company and prior
revision, and its links must target transactions in that batch. The join includes
both stakeholder change events. It keeps OCF identifiers as supplied and copies
each exact document and version pair. A version paired with different documents
makes the join fail.

Success yields a frozen array with one frozen view per transaction. Stored
transactions follow ledger order and proposed transactions follow batch order.
`transaction_id` is the OCF identifier. `transaction_row_id` is the stored UUID
or null for a proposed transaction. Each view has an `instrument` and a `consent`
field containing a frozen document and version pair or null. T21 reports a null
in either field as its own finding. A rejected join returns a fixed code and
message. Treat it as a failed read or preview.

Keep the join and its result on the server. The caller must obtain T73 evidence
with the same authorized snapshot and verify the exact T60 proposal identity and
digests. Those boundaries establish the caller, company, live grant, row and
response completeness, and proposal contents. A matching row UUID and OCF ID
establish correspondence within the supplied snapshot. T24 SQL controls vault
eligibility and checks exact versions, proposal approval and posting authority
on the applicable read or write path. Open a displayed version only through the
existing authorized vault route. The join performs no document reads and carries
no authority. Corporate consent evidence and the administrator's decision to
post are independent.

Work consists of bounded scans over the T73 and T60 collections. The limits are
5,000 combined rows, 4,096 proposed objects and 8,192 proposed links. The helper
uses the existing Node.js 24 runtime, Zod 4.6.7 (MIT) for UUID validation and
the pinned OCF v1.2.1 schema registry. The schemas retain their
[separate licence and provenance](decisions/0014-ocf-reference.md). Application
code is AGPL-3.0-or-later. No new configuration or dependencies are required.
