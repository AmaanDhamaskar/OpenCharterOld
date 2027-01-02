# Governance consent storage

The private `governance_consent_approval_revisions` table records a board written
consent subject and its approval under one company. The first revision
establishes both opaque UUIDs. Each company can establish one approval per
subject. The subject is the consent's Governance record identity. Allocate these
IDs in trusted code and carry them into M5 so the eventual minute book and
approval trace can retain the same references.

Every revision has a fresh opaque ID, an integer position, the exact authoring
administrator's user ID, grant ID and grant version, and a finite
`timestamptz` creation instant. Read and serialize times in UTC at database
precision. The membership reservation preserves the author snapshot through
grant edits and revocation. The exact predecessor foreign key ties each
successor to the same company, approval and subject at the previous position.
The unique position arbitrates competing successors. History survives
supersession, withdrawal and renewal.

Resolve the highest revision number for the exact company and approval before
checking its subject and state. A `pending` head commits to the consent content
with a 32-byte SHA-256 digest. A `withdrawn` head records explicit withdrawal of
its predecessor and has no content commitment. Eligibility ends at the
withdrawal. A renewed consent requires a fresh human decision and a fresh
pending revision after that withdrawal. A retired revision ID remains reserved
within the tenant. A `signed` head records completion of its exact pending
predecessor and carries the publication ID as its revision ID. It has no
content commitment of its own. A signed head is terminal. Timestamps can
coincide. The revision number determines order.

Treat the commitment as private. [T66](tasks/M4/M4-T66-consent-revision-commitment.md) defines the canonical,
versioned content representation for the exact company, approval,
subject and revision. It commits the approved consent content, the required
director appointment and person bindings, and the exact approved source
versions. Persist the commitment with the pending revision and use it to check
the independently resolved complete requirements. Keep the canonical content and
commitment outside Agent, search, guest and analytics paths. The table stores
only opaque references, the commitment and authoring metadata. Use fixed
failure codes in diagnostics and discard private database error details before
logging or responding.

## Transaction contract

1. Start a Read Committed transaction. Derive the tenant and requested operation
   from verified authority. Lock the company row with `SELECT ... FOR UPDATE`
   before reading Governance, Record or signing state. Run protected lookups
   in later statements so they see commits that preceded lock acquisition.
2. While holding the company lock, lock every live membership row that the
   operation relies on with `FOR SHARE OF m` on the membership alias `m`.
   Acquire them in grant ID order and recheck the company, user, exact grant
   ID, `updated_at` version, role and required workspace scopes against the
   locked rows. Include the acting administrator and, for later transitions
   that depend on a send decision, the original administrator grant that
   authorized it. Check applicable Record access, including access to sensitive
   evidence. An unchanged role and scope can carry a newer grant version.
   Follow the [T51 lock order](signing-contact-history.md#transaction-contract-for-the-signing-service)
   and hold all locks through commit.
3. Resolve the current revision using the exact tenant and approval. Compare
   the current subject, revision ID, number and state to the recorded decision
   or reviewed binding. For creation, require that the approval and subject
   are both unused. For a replacement, withdrawal or renewal, require the
   decision's exact predecessor to be current. Append the next revision
   with the validated actor, a new revision ID and trusted database time.
   The private insert trigger checks the exact live administrator grant and
   acquires a company lock with `NOWAIT` as a backstop.
4. Commit the change and its restricted audit together. For sensitive reads,
   commit their access audit before disclosing the authorized projection.
   On contention, a stale binding or missing authority, roll back. Any retry
   starts with new locked checks. Resolve an ambiguous commit against the exact
   recorded transition and audit. If the head has changed, obtain a fresh
   decision before replacing it.

## Signing and Governance handoff

[T55](tasks/M4/M4-T55-consent-requirements.md) declares the exact director
appointments and people and the source mode and count. [T65](tasks/M4/M4-T65-consent-source-versions.md)
pins each document and exact version to that declaration. Persist the pending
revision, declaration and complete [source set](signing-consent-requirements.md#exact-source-bindings)
and the restricted audit together. [T66](tasks/M4/M4-T66-consent-revision-commitment.md)
verifies the commitment against independently resolved content and bindings
before signing use. [T56](tasks/M4/M4-T56-consent-review-links.md)
binds that revision to an immutable envelope review with one assignment and
authentic contact binding per required director. The service resolves current
contacts and appointments independently and checks the full [T27 roster
contract](signing-roster.md) under the same locks. Incomplete requirements or
a commitment mismatch make the revision ineligible for signing.

A current administrator separately authorizes sending the exact reviewed
envelope. Each required director verifies their own bound mailbox, consents to
electronic signing and explicitly confirms their own signature. Recheck the
current approval, review, sources, contacts, applicable authority and credential
state before each protected effect. If a revision changes or is withdrawn,
stop use of its stale reviews and credentials and require fresh bindings,
review, send authorization and signer confirmations on a new pending revision.

[Standard completion](signing-standard-completion.md) rechecks both exact
signature receipts, the current pending revision and its distinct named
signers, and the complete authorized standard finalization. It commits the
completion checkpoint, PDF versions, certificate and signed successor
together. The original pending record and its source and roster history
are retained. A current pending lookup sees the signed head and denies the
original revision. The amendment and withdrawal trigger rejects further
successors. M5 can use the same consent
identity and exact closure receipt for its minute book and approval trace.
Agent and Equity decisions authorize their respective operations. See the
[signing lifecycle](signing.md#linked-governance-and-equity-records).

The original revision validation and history rows remain in place. Migration
05830 extends the state constraint to admit an exact completion-bound signed
successor. It adds no configuration, dependencies or licence changes. The
existing AGPL-3.0-or-later licence applies.
