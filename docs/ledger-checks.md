# Ledger checks

Call `checkLedger(snapshot, asOf, proposal?)` from `@opencharter/equity/server`.
Pass the complete, ordered [authorized ledger snapshot with posted evidence](equity-reading.md#include-authorized-posted-evidence)
and an inclusive ISO civil date. For a preview, pass the exact proposal from
`parsePendingEquityProposal` or `parseApprovedEquityProposal`. Authorize and scope
the read before calling. Check proposals at a cutoff covering all transactions
under review. Use the same immutable snapshot and proposal identity for all
related cap-table and preview calculations.

Each finding contains a code, severity, observation date, subject ID, sorted
source IDs, a structured calculation and a next step. IDs identify OCF objects
unless a field explicitly identifies a request or stored row. Whole shares are
integer strings and fractional shares are reduced ratio strings. Dates, evidence
and next steps describe the supplied records. The function performs no I/O
and carries no posting authority.

- Authorization checks compare dated outstanding stock with the recorded issuer
  limit and each applicable class limit. Unknown terms leave the limit and excess
  null, including when the balance is zero. The calculation carries the effective
  authorization and the last daily quantity evidence. See [authorization history](authorization-history.md).
- An overdraw uses dated plan commitments after explicit returns. The calculation
  includes the closing reserve, charges, credits and signed availability in the
  share units of the observation. See [equity plans](equity-plans.md).
- Grant findings use the original option grant date and the [class-specific 409A window](grant-valuations.md).
  The exact anniversary and grant day count. Future, unrelated and stale records
  cannot establish a current valuation. An unresolved class or untimely board
  evidence retains an unconfirmed reason and the available source IDs.
- [Transaction evidence](equity-evidence.md) checks each applicable posted or
  proposed transaction for the exact instrument and corporate consent links.
  Each missing link has its own finding. A transaction in a pending proposal
  also has a missing posting approval finding. Posted rows come from the
  approval-gated ledger. A verified approved proposal supplies its separate
  decision evidence. Posting still requires the normal authority, revision,
  approval and content checks at execution. The existence of a link supports a
  records review and does not establish document sufficiency.
- [Original restricted-stock evidence](stock-vesting.md) supplies a possible
  83(b) review for direct stock with recorded restriction evidence and for
  stock from early exercise. The calculation carries the original security,
  trigger date and transaction, issued shares and known or unresolved vesting
  at the trigger. Dispositions preserve the original evidence. Successor
  certificates create no additional review for the same original. The finding
  gives no tax determination, deadline or filing status.

Active capacity findings are dated at the cutoff and retain the opening
observation. A plan calculation uses its latest balance change on or before
that date. `historicalFindings` preserves authorization and pool intervals that
closed before or at the cutoff. It includes the opening finding and the
closing evidence. `resolved` means the recorded closing terms and counts
no longer show an excess. An authorization exception ending without a known
limit is `unconfirmed`. Findings and historical entries are ordered by date,
subject ID and code using code-unit ordering.

An evidence join or stock replay failure returns the original error. On
success, carry `diagnostics` in the review. An instrument replay diagnostic
makes plan and restricted-stock calculations unavailable while preserving
the available authorization, option valuation and transaction evidence
findings. A plan or stock vesting error retains the corresponding diagnostic
independently. A missing calculation is unavailable until resolved. Keep the
results behind the existing server-side Equity scope and use the authorized
vault route to display any exact document version.

The server API reuses one checked stock replay and the existing replay and
evidence limits. It adds no dependencies or configuration. The existing Node
24 runtime, Ajv 8.20.0 and Zod 4.6.7 (MIT) are used as in the underlying
replay and evidence join. The pinned OCF v1.2.1 schemas retain their
[original licence and provenance](decisions/0016-ocf-validation.md). Application
code remains AGPL-3.0-or-later.
