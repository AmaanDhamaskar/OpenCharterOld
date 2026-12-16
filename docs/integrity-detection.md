# Equity integrity detection

The internal `detectIntegrity` sweep takes a trusted Equity scope, the complete
[authorized ledger revision with posted evidence](equity-reading.md#include-authorized-posted-evidence),
and audited projections of linked vault versions. It checks every posted transaction, including
both stakeholder change event types. Pass an optional `targetTransactionRowId` from the same
authorized revision to rerun one transaction. A targeted rerun still uses the full revision when
deciding whether a term belongs to one transaction.

Use the caller's live session, company, user, membership ID, membership version and current ledger
revision for the full read. Supply the bound reader's `selection` and augmented `snapshot` as
`ledger`, and the same identity and revision as `scope`. Use the same timestamp spelling in all
three sources. Use current source authorization before opening content and recheck the session,
grant, revision and exact vault heads before releasing findings. Reject an incomplete Equity read
before invoking the detector. An authorization or snapshot mismatch throws a fixed error.

Each `vaultSources` projection binds the same scope to `documentId` and `versionId`. Use live
Equity vault access with `workspace: "equity"`, `privileged: false`, `sealed: false` and
`current: true`. Supply `reviewPages` as existing [audited term review receipts](term-review-wire.md)
for the pages being compared, or an empty array when reviews are unavailable. Signature evidence is
optional. Supply `signature: null` unless the adapter verified a `signed` or `unsigned` status
and its `evidenceId` for this exact version. Until authoritative signing records are available,
use null. PDF content, extraction state and ledger posting approval convey no signature status.

Null Equity links produce independent missing consent and missing instrument findings. An absent
or ineligible vault projection yields unavailable instrument evidence without a document link.
An eligible instrument without signature evidence yields a separate finding. A source must have an
explicit verified unsigned status for an unsigned finding. Conflicting source receipts throw a fixed
error.

Term comparison uses confirmed or corrected human reviews with exact page citations. It
compares a convertible issuance's investment amount with a reviewed Purchase Amount and a single
conversion trigger's recorded valuation cap with a reviewed Valuation Cap. The detector skips
term comparison for non-convertible transactions and instrument versions linked to multiple
transactions. Stale audited page receipts throw a fixed error when examined for term comparison.
Unresolved fields and conflicting reviewed values yield no term mismatch. Currency and decimal
equality use the existing Equity exact-value API. Decision locators, reviewed values and ledger
identifiers are data. Resolve links through current authorization and render data as text.

Results follow ledger order, with a fixed order within each transaction. Stable fact keys identify
the transaction and finding type, including the field for a term mismatch. Fact versions bind
the immutable row and cited evidence. An unrelated revision append preserves existing keys and
versions. The default result limit is 128 and the maximum is 512. Check `truncated` before treating
the returned findings as exhaustive. Input bounds follow the 5,000-row Equity reader, with up to
128 review page receipts per version projection and 512 total in-scope review page receipts.

The detector uses Node 24, existing AGPL-3.0-or-later Core and Equity packages and Zod 4.6.7
(MIT). It adds no dependencies or environment settings and performs no I/O or mutations.
