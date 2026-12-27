# Governance consent director and source requirements

The private `opencharter_private.governance_consent_requirements` table
stores one declaration per [T52 pending consent revision](signing-consent-storage.md).
The row identifies the exact company, approval, subject, revision number and
revision ID. Both director bindings are required in the same insert. Each
binding contains a distinct person ID, a distinct director appointment ID and
the appointment's exact `updated_at` version. Preserve the microseconds when
serializing these timestamps in UTC. The two positions have no signing order.
The [T27 roster check](signing-roster.md) treats the director pair as a set.

Tenant-qualified foreign keys link both people, both appointments and the
revision to the corresponding records. At insertion the database also checks
that the revision is the current pending head, its exact administrator grant
is live and both appointments still have the declared person, director kind
and version. The historical binding keeps the recorded value after a term or
contact changes. It has one `standard` (Vault) or `sealed` source mode and an
exact count from one through eight. A declaration cannot be added to a
superseded or withdrawn revision. A new authoring decision creates a new
revision. The previous declaration stays available for authorized history.

The private `current_governance_consent_declaration` lookup returns the
complete declaration only for the exact pending head and both still-matching
appointment versions. It yields no row for an absent declaration and never
falls back to a prior revision. Its result contains identity, appointment
versions, source mode and count. Table and function ACLs exclude authenticated
and anonymous browsers and the shared worker role. The declaration is an
intermediate input to signing eligibility. A matching declaration cannot
supply an eligible roster until the exact T65 sources and T66 commitment
verification are available and pass.

## Exact source bindings

The private `opencharter_private.governance_consent_sources` table attaches one
row per document to the exact company and T55 revision. Its bounded slots
allow only the declared count. Each slot and document identity is unique
within a revision. The slot counts rows and carries no signing order.
`current_governance_consent_sources` yields every binding when the exact
pending declaration still resolves and its full set is present. An absent,
partial, superseded or withdrawn set yields zero rows. Historical rows stay
immutable and accessible only through authorized history. The table and both
functions exclude browser and shared worker access.

- **Standard.** Store the exact Vault document and version pair. A
  tenant-qualified foreign key fixes both against one immutable Vault
  version. A later Vault version leaves the approved pair unchanged. A
  replacement for signing needs a fresh approval revision.
- **Sealed.** Use direct private browser input and a tenant-scoped,
  authorized upload. Allocate an opaque document identity, source version,
  upload identity and exact immutable ciphertext artifact version. Pin those
  identities and the private SHA-256 binding of the exact serialized,
  randomized authenticated ciphertext payload, including nonce and tag.
  Validate this binding against authoritative upload metadata and the
  ciphertext version. Each sealed source version, upload identity,
  ciphertext version and binding is single-use within the company, including
  history. For a renewed consent, prepare fresh upload and version bindings.
  Keep the original bytes and plaintext digests in the browser. The sealed
  fields are required together. Standard rows can only bind a Vault pair.

## Private service transaction

1. Start a Read Committed transaction and derive the company and operation
   from verified authority. Follow the
   [T51 lock order](signing-contact-history.md#transaction-contract-for-the-signing-service).
   Lock the company with `SELECT ... FOR UPDATE`. In later statements, lock
   each applicable exact live membership row with `FOR SHARE OF m` in grant
   ID order. Compare the company, user, grant ID, full `updated_at` version,
   role and required scopes against the locked rows. For declaration writes
   include the T52 authoring administrator. For reads and later transitions,
   include the authorized caller and every other grant on which the operation
   depends, including the send-decision grant when applicable. Take fresh
   statement snapshots after waiting for locks and hold all locks through the
   state or access audit commit.
2. At authoring, resolve both director terms independently from the company
   record and check that each covers the trusted civil date of the operation.
   Validate the administrator's recorded decision over the exact director
   and source set. Compute the [T66 commitment](tasks/M4/M4-T66-consent-revision-commitment.md)
   and insert the T52 pending revision, the T55 declaration, all T65 sources
   and the restricted audit in the same transaction. Check the complete
   source lookup before commit. Roll back if it yields no rows or any binding
   differs. The source insert trigger separately rechecks the current
   pending head and locks the exact T52 authoring grant as a backstop.
   The service acquires every applicable grant lock before insertion.
3. Before approving a review or any subsequent signing use, resolve the
   complete set in a separate statement under those locks. Load the T52
   commitment from the exact pending revision. Recompute T66 from the
   independently resolved consent content, exact declaration and source
   bindings, and compare it with the stored value. An incomplete set, stale
   approval or commitment mismatch stops use.
4. Recheck current source eligibility. For standard, resolve each exact
   company, Vault document and version again. Check the operation's live
   workspace and privilege access. Privileged material is ineligible for
   guest review. For sealed, require the deployment to allow sealed mode
   and independently resolve the live authorization for the exact company,
   private upload, document, source version and ciphertext artifact version.
   Match the stored sealed binding against that exact payload. Authenticate
   the [T20 original PDF context](signing-sealed-resources.md) using
   authorized metadata, including purpose `document`, company, envelope,
   numeric revision, immutable review revision, resource, document, slot
   and source version. Match the original resource to the approved upload
   and its exact ciphertext version. The browser opens and validates the
   authenticated original. Bind any normalized rendition, candidate or final
   file through its own purpose, resource, ciphertext version and required
   receipt. Apply the [PDF limits and validation](signing-pdf.md#isolation-and-bounds).
5. Resolve the two active [director contact revisions](signing-contact-history.md)
   independently. Match each current person, appointment and authoritative
   contact revision, evidence version, recipient assignment, delivery
   contact version and approved mailbox to the exact review using T27.
   Validate the plan, fields and [document grants](signing-grants.md) for
   the exact source versions. Require each requested operation and field
   to be covered by the appropriate assignment's live grant. Sealed reviews
   require preview and download for both directors on every document.
   Before sending or later effects, recheck the recorded send decision,
   current eligibility, revocation, expiry and the required signing stage.
   Commit the scoped access audit before disclosure. Keep private values
   out of logs, guest surfaces, search and Agent inputs. Use fixed errors
   and retry contention only with fresh locked checks.

No configuration or dependencies are added. The existing AGPL-3.0-or-later
licence applies.
