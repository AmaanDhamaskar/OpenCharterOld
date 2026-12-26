# Reviewed signing recipients

Each row in `opencharter_private.signing_envelope_recipients` binds an
assignment, an opaque recipient principal and a delivery contact version to
one company, envelope and immutable review. Use
`(company_id, envelope_id, review_revision_id, assignment_id)` for later
assignment references. A principal and a delivery contact version each
identify at most one assignment in that review. An opaque principal may
participate in later reviews. The foreign keys require the matching envelope
purpose and mode and the exact pair of review GUID and revision number.
[Envelope storage](signing-storage.md)

An immutable review records either serial or parallel recipient routing.
Each recipient must match that choice. Signing requires the signer role.
Secure send requires the viewer role and parallel routing. Serial slots
are distinct integers from 1 through 64. Parallel assignments have no
serial slot. Existing reviews with unknown routing retain their history.
To project recipients for such an envelope, create a new review with
explicit routing. [Plan validation](signing-plan.md)

## Contact protection

Both modes reference the tenant's private company key record. Persist
the version-1 wrapper from `sealSigningMetadata` for the `delivery-contact`
purpose. Its resource ID is the delivery contact version ID. SQL checks the
exact wrapper shape, canonical unpadded Base64url, nonce and tag lengths,
and a nonempty ciphertext of at most 384 bytes. The private service must
authenticate the wrapper using independently resolved company, envelope,
review, mode, assignment, contact version and purpose. Seal the delivery
copy for its exact review even when the approved address is unchanged.
[Decision 0035](decisions/0035-signing-metadata.md)

The contact version identifies the delivery copy. The private service must
resolve the current authoritative director contact version and pending
approval, match both to the reviewed assignment, and use the exact approved
mailbox. Recheck the bindings and current authority before delivery,
signature and closure. Require audited access to open contact metadata and
record mailbox control separately. The recipient row carries only opaque
identifiers, routing metadata and the protected delivery contact. Sealed
content, plaintext identities and raw capabilities stay outside this table.
[Signing authority](signing.md)

## Access and review validation

Explicit ACL revokes and four deny-all RLS policies restrict the table,
including from the shared worker role. The migration adds no service
entrypoint. Recipients and their contacts stay outside Agent, Vault, search,
extraction and indexing. Updates and deletes are rejected, and a statement
trigger protects history from truncation.

A later atomic review operation must validate the whole plan against its
commitment, including complete routing, contiguous serial order, the
1–64 recipient count for either routing kind, required signers, and the
approved documents, grants and fields. Persist the complete recipient set
with the review in that operation. Later document and field constraints
belong to M4-T21 and M4-T22. Service checks still govern review, send and
disclosure authority for every mode and purpose.

There are no configuration, dependency or licence changes. The rollback-only
suite uses synthetic fixtures in isolated Supabase.
