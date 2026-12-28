# Initial signing invitation intents

A new T95 `approve_send` for standard or sealed signing commits one private
invitation intent per reviewed signer. A new T95 `approve_share` for standard
secure send does the same for each reviewed viewer. The T95 decision, T10
`send_authorized` event and journal head, and the entire recipient set commit
together. Rejection creates no work. Decisions already recorded before the
migration retain their history with an empty invitation-set version.

[Delivery decisions](signing-decisions.md) · [Signing journal](signing-journal.md)

## Stored bindings

Each intent carries a database-generated delivery operation UUID unique
within its company. A second unique key limits each exact reviewed
assignment to one initial intent. Tenant-qualified foreign keys pin the
exact initial decision operation, action, authorizing membership and
review, plus the assignment, recipient principal, role, mode and reviewed
delivery contact version. The immutable decision preserves its
administrator user and membership version. When applicable, the intent
references the exact T56 link and one of its two assignment and delivery
version pairs. The link supplies the preserved consent revision, appointment,
protected contact revision and evidence references.

The intent starts at generation one with purpose `sign` or `view`. The
predecessor, sealed attempt and attempt authorization are empty. The table
contains opaque identifiers and routing context derivable from the immutable
recipient row. It carries no mailbox, verification material or protected
content. The intent UUID identifies the operation. A separate T118 UUID
identifies the invitation row after qualified issuance.

[Delivery protocol](signing-delivery.md) · [Consent links](signing-consent-links.md) ·
[Invitation storage](signing-guest-storage.md)

## Approval transaction

The qualified writer must first authenticate the deciding administrator
under the T88 member lane. In Read Committed, take the company lock, then
lock exact deciding, reviewing, assembling and applicable consent membership
rows in ID order through commit. Use fresh statements to recheck users,
roles, scopes and full membership versions after acquiring the locks.
Under the established envelope and review locks, resolve the current
reviewed selection and T77 terms. Verify T79 using the complete authoritative
projection, including the exact T56 links, recipient set, access grants,
source versions and reviewed protected delivery versions. Confirm any
required Record and mailbox bindings in the qualified private lane.
The database reuses T95's lock and exact-version checks and compares the
stored review commitment. The writer supplies the qualified reconstruction
and verification of T79.

Use a plain decision insert. Conflict suppression can skip the decision row
after T95 has run its before-insert journal work. Let duplicate decisions
fail and use the exact recovery path below.

The database checks for 1 to 64 coherent recipients, exact applicable T56
pairs and dense slots starting at one for serial signing. It stages the
whole set, checks the number of inserted rows, and rechecks wall time
against terms expiry. Recipient inserts use Read Committed and take the
same company lock. Once a new initial decision has fixed the set,
additional assignments for that review fail. A later intent failure rolls
back all earlier writes in the decision statement.

[Review commitment](signing-review-commitment.md) ·
[Review terms](signing-review-terms.md) · [Contact history](signing-contact-history.md)

## Eligibility and recovery

Parallel assignments can be considered independently by a later qualified
claim. In a serial review, the next slot can qualify only after all earlier
required signature receipts have committed. Every claim and issuance must
independently recheck the current authoritative decision and grants,
review, source versions, role and live stage, contact binding, expiry and
revocation under the applicable locks. A viewer remains limited to the
exact approved secure-send release. Sealed final confirmation requires its
own attempt authorization.

Recover an uncertain commit on a fresh connection under T88. Reauthorize
the recovery and compare the original command UUID, company, action,
principal and exact membership version, review commitment and evidence
identity. Read the original decision, journal reference and complete
assignment-to-operation mapping. Exact replays resolve those committed
operation IDs. Changed inputs fail closed. Retry a genuinely absent
transaction with the same inputs only after repeating the locked checks.
A scoped recovery receipt supplies history. Later eligibility requires
separate authorization.

The table forces RLS, has deny policies for all four operations and revokes
for browser, shared worker and authenticator roles. There is no runtime
claim, issuance or dispatch entry point. T87 applies to session and bound
parameter controls, fixed diagnostics and commit recovery. This change
adds no settings or dependencies and uses the repository's
AGPL-3.0-or-later licence.

[Private signing service](signing-service.md) ·
[SQL diagnostics](signing-sql-privacy.md)
