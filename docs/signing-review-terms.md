# Signing review terms

`opencharter_private.signing_review_terms` records the exact terms reviewed
by a company administrator. The key is the company, envelope and immutable
review GUID. The row also binds the matching review number, envelope
purpose and mode, reviewer user ID, membership ID and complete membership
`updated_at` instant. PostgreSQL stores the instant as `timestamptz`. Preserve
UTC microseconds when exchanging it with another service. A membership ID
reservation keeps the old binding resolvable after revocation. Eligibility
requires the exact live membership.

| Profile | Disclosure and access logging | Electronic consent and private evidence retention | Assembler |
| --- | --- | --- | --- |
| Standard signing | Required | Required | Absent |
| Sealed signing | Required | Required | One designated administrator |
| Standard secure send | Required | Absent | Absent |

`expires_at` is a finite UTC instant strictly later than the trusted
insertion time. A protected operation requires a trusted finite instant
strictly before expiry. The private lookup also checks database wall time
after taking its locks, so an operation that waited past expiry fails.
Expiry and terms do not issue, extend or change a credential.

## Policy versions

`signing_review_policy_versions` keys each entry by company, purpose, mode,
kind and positive version. A reference resolves only in that exact scope.
The private review service provisions these immutable rows from trusted
deployment policy. The version 1 definitions are below. A different
standard or sealed disclosure uses a distinct profile key, even when the
number agrees.

- **Disclosure v1** shows the exact expiry, purpose and document access
  allowed for the recipient. Each profile displays **Document access is
  logged.** before access. Signing also discloses that the service records
  verified signing identity, time and server-observed address when available
  as private evidence. It displays the authorized evidence recipients
  described in the signing access contract and the pinned retention
  period and applicable holds before electronic consent. Sealed signing
  also explains restricted browser custody, the designated assembler
  and which marks are visible in the completed document.
- **Access logging v1** requires committed delivery and document access
  audits in every profile. Signing also commits the applicable consent and
  signature events. Optional viewer engagement metrics follow separate
  deployment settings and do not change these audit duties.
- **Electronic consent v1** requires a verified signer to affirm electronic
  signing for the exact assigned document set and review before separately
  confirming the signature. The later service pins the notice version and
  explicit acceptance in the consent receipt.
- **Private evidence retention** pins a company-selected positive number of
  days for the private signing evidence and certificate projections.
  Measure the period from capture of the corresponding evidence or
  completion of the certificate projection. Applicable holds extend
  retention. Keep the disclosed period and the hold rule with the review
  through later changes. The service owns evidence custody, recipient
  authorization and audited disposal. Operational credentials, delivery
  copies and viewer analytics have separate lifetimes.

These definitions implement the
[signing notices and retention contract](signing.md#guest-credentials-and-evidence-privacy).
Introduce changed fixed policy meanings with a new supported version and
retain the definitions of prior versions. Append a new retention version
when the period changes. Existing terms retain their original references.
The tables store opaque authority and review IDs, timestamps, policy
versions and a retention period. They have no free-text field, document,
mailbox, private evidence, passphrase or key. This migration adds no
configuration variable, dependency or licence change. AGPL-3.0-or-later
applies.

## Current review and grant checks

In the private review transaction, resolve the authenticated company and
reviewer independently, then persist all reviewed resources and select the
new immutable review. Resolve any Governance consent through
[T56](signing-consent-links.md) and append its link before terms. The terms
pin its exact approval revision or explicitly declare absence with a null
reference. A link added to an unlinked review makes those terms ineligible.
Keep the T56 reviewer and author bindings independent and require their
exact current grants in addition to the terms reviewer. A changed grant,
approval, appointment, contact or reviewed roster that fails T56 also
makes linked terms ineligible.

Acquire locks in Read Committed before inserting or evaluating terms.

1. Take the tenant's company row `FOR UPDATE` before resolving live state.
   Resolve the trusted actor, terms reviewer and assembler, caller, consent
   author and reviewer and any decision authorizer that applies to the
   operation in separate statements after the company lock.
2. Take the union of applicable exact membership rows `FOR SHARE OF m`,
   scoped to the company, in membership ID order. In a fresh statement,
   recheck each row's tenant, user ID, membership ID, full UTC version, role
   and the workspace scopes required by the actual operation. A same-role
   and same-scope edit still changes the version. Hold all locks through
   commit. Retry contention in a new transaction and repeat every check.
3. Resolve the exact envelope and both review identities. Verify the
   lifecycle state permitted by the requested operation, the current pointer
   and retirement watermark, and any required live link. Resolve the pinned
   policy versions and the reviewed assembler for sealed signing. Take the
   operation time from the database under the locks, then check strict
   expiry at the last authorization boundary before the operation.

The owner-only insert backstop checks the exact selected review in
`reviewed` state and requires live administrator grants and a future expiry.
The private `current_signing_review_terms` lookup returns the exact row or
no rows. It locks the company, stored grants, envelope and review, and checks
current structural eligibility. When it finds a consent link, it invokes
the existing T56 checks. This lookup uses the envelope's existing T56
retirement watermark for all profiles. A replacement or pointer reset,
even with no successor terms, retires the old selection. Decline, revocation
and expiry retire the selection. Completion supports a separate scoped
release or closure while the envelope remains completed and otherwise
eligible. Leaving completion retires the review. Existing reviews with
missing terms are ineligible. Create a fresh reviewed revision when moving
a legacy or changed review to this contract.

## Assembler and delivery authorization

Only sealed signing designates an assembler. Resolve the designated
same-company user and exact live administrator membership from the terms
for that review. The assembler may also be the reviewer. After authenticating
the assembler session and validating the requested operation's scope and
applicable approval, set T30's `assemblerId` to the stored assembler user ID.
For a signer preparing a private submission, derive the same ID from the
approved terms and the independently resolved signer assignment. Bind
`companyId`, `envelopeId`, `reviewRevisionId`, the exact revision number, and
the assignment, submission and resource identities in the
[T30 context](signing-private-fields.md). Resolve the same scope before opening
or releasing a submission or opening. Never resolve this principal from a
browser-supplied identifier, a guest claim or a shared passphrase. A changed
assembler or grant requires a fresh review and the replacement procedure in
T30. Storage grants no assembler access by itself.

The review service must establish the exact terms and show them together
with the complete plan, source versions, artifact bindings, recipient
assignments, access grants and any linked approvals before freezing the
review. Bind these independent inputs in the
[T79 commitment](tasks/M4/M4-T79-envelope-review-commitment.md) and commit the
terms, immutable review and evidence together. The authorization and
delivery services must then independently verify the commitment, exact
live authorities and source access, policy resolution, profile and mode
settings, current lifecycle, expiry, revocation and the applicable T56
and T71 checks. Require a distinct recorded administrator decision for
the exact send or share. Recheck authority immediately before each effect,
including dispatch, credential issuance, guest access and signing. Later
signing stages also require the applicable recipient verification,
electronic consent, confirmations, receipts and finalization approvals.
Commit the applicable decision, state transition, audit or receipt through
its own authorized operation.

Neither table nor either private function is granted to browsers or the
shared worker, including its RLS bypass role. The migration exposes no
endpoint, decision, message, lifecycle operation, document or credential
access. Historical terms remain available to authorized private audit code.
