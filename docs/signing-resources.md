# Reviewed signing resources

## Recipients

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

## Documents and recipient grants

Each row in `opencharter_private.signing_envelope_documents` records the
reviewed document ID, exact opaque source version ID, one-based document
slot and declared page count. The document ID and slot are unique within
the company, envelope and review. Slots range from 1 through 32 and page
counts from 1 through 10,000. The document binds both forms of the review
revision and inherits the envelope's purpose and mode by foreign key.
The source version is an opaque reference. Resolve it through the
authorized source service for the applicable mode. [Plan validation](signing-plan.md)

Each row in `opencharter_private.signing_envelope_document_grants` binds
one explicit recipient assignment to one document and its exact source
version in the same company, envelope and review. Standard signing and
standard secure send support `preview-only` and `preview-and-download`.
The initial sealed profile accepts signing documents and
`preview-and-download` grants. A document grant controls visibility.
Field assignments independently control who can fill each field.
[Document grants](signing-grants.md)

## Access and review validation

Explicit ACL revokes and four deny-all RLS policies restrict all three tables,
including from the shared worker role. The tables have no service
entrypoints. Reviewed documents, grants, recipients and contacts stay
outside Agent, Vault, search, extraction and indexing. The resource rows
store opaque identifiers, bounded metadata and protected delivery contacts.
Document bytes and their storage locations belong to the applicable
artifact service. Updates and deletes are rejected, and statement triggers
protect history from truncation.

A later atomic review operation must validate the whole plan against its
commitment, including complete routing, contiguous serial and document order,
the 1–64 recipients and 1–32 documents, and all required signers and fields.
Require at least one grant per recipient and per document, a matching
grant for each field, and a download grant for every recipient and
document pair in sealed mode. Persist the complete projection with the
review in the same transaction.

The atomic operation must independently resolve exact source versions,
verify the actual PDFs and page counts, and enforce live source eligibility
and administrator and recipient authority. Exclude privileged sources from
guest review. Recheck current authority, the approved grant and source
versions, revocation and expiry at the applicable delivery and artifact
release operations. [Signing authority](signing.md)

There are no configuration, dependency or licence changes. The rollback-only
suite uses synthetic fixtures in isolated Supabase.
