# Director signing contact history

`opencharter_private.signing_director_contact_revisions` stores the authoritative
contact chain for one person in one company. The first establishment allocates
the stable `contact_record_id` and its first revision ID. Each following revision
has a fresh ID, the next revision number and the preceding revision's exact ID.
The constraints keep the record and person fixed throughout the chain and
prevent competing revisions from using the same position.

The highest revision number for a company and person defines the current
state. Resolve that row before checking its state. An `active` row contains the
[T26 encrypted mailbox](signing-contacts.md#protection) and the exact company key
version. A `withdrawn` row records the removal of the live binding and has no
ciphertext or key version. Establishing a contact again appends a fresh active
revision on the same record, even for the same mailbox. Historical review
reads resolve the exact requested revision under its own authorization.

Each revision records a UTC instant, the actor's administrator grant ID and
version, and the exact same-company source document version. A withdrawal
also requires an actor and evidence version. Timestamps are finite and
nondecreasing along the chain. The revision number determines order when
times coincide. Storage verifies the actor and exact live administrator grant
at insert. A persistent, tenant-qualified membership reservation preserves
the authority snapshot when the administrator's role changes or the grant is
revoked. A contact's history also survives changes to director appointments.
Current appointment and signing authority are resolved independently.

The storage constraint checks the exact version 1 wrapper shape, canonical
unpadded Base64url, and the 254-byte ciphertext limit. It stores none of the
plaintext, normalized addresses or mailbox digests. The authorized service
uses the T26 helper to validate the mailbox and authenticate the ciphertext
against the expected company, person, record, revision, evidence version and
key version. Keep these private revisions and evidence references out of
Agent, search, guest and analytics paths.

## Transaction contract for the signing service

1. Start a Read Committed transaction. Acquire the company row with
   `SELECT ... FOR UPDATE` before reading the person, current contact, evidence,
   appointment or grant. Use the same lock for administration, sensitive
   contact reads and signing state transitions. It conflicts with the company
   lock taken by Record writes. Run protected lookups in separate statements
   after taking the lock so they see transactions that committed while it was
   being acquired.
2. After taking the company lock, lock every live membership row on which the
   operation's authority depends. Select from `public.memberships` with
   `FOR SHARE OF m` on the membership alias `m`, scoped by the trusted company,
   user and exact grant ID. Acquire multiple grant locks in grant ID order.
   Recheck the locked rows against the expected company, user, grant ID and
   `updated_at` version, and verify the role and workspace scopes required by
   each operation, including any evidence access. This applies to the
   administrator for contact changes, the authorized caller for sensitive
   reads, and every live grant required by a signing transition, including the
   original administrator grant when the transition relies on the send
   decision. An update that retains the role and scopes can advance the grant
   version independently of the company lock. Hold the company and grant
   locks through commit of the protected read and audit or the state change
   and audit. On a missing or stale grant, roll back before releasing contact
   material or committing the transition. Any retry after lock contention or a
   deadlock starts a new transaction and repeats the locked checks.
3. Resolve the exact company and person from trusted state, then read the latest
   revision for that pair. Match the decision's expected record, predecessor
   and version to the live chain. For an initial establishment, require the
   chain to be absent. On contention or a stale decision, roll back and
   re-read under lock. Require a fresh decision if the expected binding has
   changed.
4. For administration, independently validate the recorded decision, current
   company Record and exact evidence version under the required locks.
   Establish that the mailbox belongs to the intended director, using the
   evidence and confirmation rules in T26. Authorize access to the evidence
   through its current permissions. Take the trusted time from the database.
   Build the wrapper under the new revision context, append the revision and
   commit the restricted audit together. Keep contact values and ciphertext
   out of diagnostics and public receipts.
5. Before disclosing historical or current contact material, independently
   authorize the sensitive access under the required locks, authenticate the
   expected T26 revision under the correct company key and commit the access
   audit. Release only the authorized projection after commit. A current
   binding requires the highest revision number and an active state.
6. Before each pending signing transition, compare the current contact with
   the review's exact binding and recheck the related authority and source
   under the required locks. A withdrawal yields no active mailbox. It
   invalidates the old contact binding for send authorization, dispatch,
   code issuance and redemption, guest sessions and access, consent,
   signatures, sealed candidate review, finalization and closure. Retire stale
   invitations, challenges and sessions within the authorized lifecycle. A
   fresh active revision requires a new review, send decision and recipient
   verification. Preserve the original review and its
   [separate delivery copy](signing-contacts.md#administration-and-review).

The private insert trigger also takes the company lock and fails immediately
on contention if a caller reaches it without first acquiring that lock. The
schema provides storage and integrity constraints. Trusted decisions, live
evidence checks, audited access and signing effects belong to the service
integration. The stored revisions are append-only, including the encrypted
payload. Use the recorded key version for historical opens under the existing
company-key configuration. Any future in-place rewrapping or retention
mechanism requires a separately authorized design for preserving review and
audit bindings. There are no new configuration settings or dependencies.
The existing AGPL-3.0-or-later licence applies.
