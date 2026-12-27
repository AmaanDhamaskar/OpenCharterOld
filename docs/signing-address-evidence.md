# Private signing address evidence

`opencharter_private.signing_address_evidence` holds the encrypted address
projection for a recipient signature in either signing mode. It references
the exact tenant, envelope, immutable review, journal sequence, recipient
assignment and evidence GUID. The journal event must be `signed` and carry
that assignment as its recipient principal. The envelope supplies the
immutable mode and signing purpose. The journal's recipient foreign key
requires the assignment to belong to that review, where the signing
purpose requires the signer role.

Within a tenant, an evidence GUID can identify only one projection. Each
journal event can have only one projection. History triggers protect the
binding and wrapper from replacement and removal. Owners can insert and
read the rows. Direct table access is denied by ACLs and RLS for all API
roles, including the shared worker role. The [signing journal](signing-journal.md)
keeps its existing append operation, digest format, opaque evidence IDs
and checkpoints. Existing journal rows need no backfill.

T15 authenticates the company, envelope, review, mode, assignment and
evidence GUID. The journal sequence is recorded by the attachment. A
projection insert requires exactly one recipient signature for that T15
context when it records the attachment. If two eligible events share the
context, both attachment requests fail, regardless of which is tried
first. The envelope determines the mode. The exact event foreign key
also checks the selected sequence.

The insert checks for ambiguity while holding the same envelope row lock
as the journal append. A standalone insert fails with a retryable lock
error if an append already holds the lock. Retry the entire transaction
after a lock or serialization failure. In the atomic signing operation,
the append already holds that lock. A later generic append can reference
the same GUID, and the existing projection remains bound to its original
sequence.

## Record the signature and its evidence together

The future private signing operation must derive the scope and actor from
the verified guest session and exact reviewed signer assignment. Under
the signing transaction's locks, recheck current authority, the active
review, source and recipient scope, ordering, expiry, revocation, the
committed electronic consent and the signer's explicit confirmation.
Resolve retries against the committed result for this exact action.

Use the direct peer address or an independently authenticated configured
ingress that replaces incoming forwarding claims. Store the provenance
with the address inside the projection. When the observation is absent
or unreliable, seal the `unavailable` projection with a null address.
Viewer tracking, guest-supplied values and observations from other
requests supply no signing evidence. Disclose the evidence, authorized
recipients and retention rule before consent.
[Signing notices](signing.md#guest-credentials-and-evidence-privacy)

For a new signature, allocate a fresh evidence GUID and seal the
projection with the [T15 metadata helper](decisions/0035-signing-metadata.md).
Use the independently resolved company key and the exact company,
envelope, review GUID, mode, assignment, evidence GUID and
`signing-evidence` purpose. Append the recipient's `signed` event via
`append_signing_event` with its authorized source commitment and that
same evidence GUID. Use the returned event count as the sequence when
inserting the projection. Commit the append, head advance, evidence and
associated signature state and retry receipt in the same transaction.
Abort the transaction if any step fails. Return success only after commit.
Retry an aborted transaction as a whole and reuse the committed result
after an uncertain response.

The SQL check accepts only the version-1 four-field wrapper, with
canonical unpadded Base64url, a 12-byte nonce, a 16-byte tag and nonempty
ciphertext of at most 384 bytes. SQL binds the row to the event. The
metadata helper authenticates the wrapper against its independently
resolved context and validates the decrypted projection. A wrapper copied
to a different evidence GUID or scope fails authentication.

## Verify authority, audit and decrypt

A later certificate projection must authorize the current caller for the
specific company, issuance, signer evidence and permitted purpose. Resolve
the committed event from the trusted journal checkpoint and verify its
chain, recipient, reviewed assignment, mode and evidence GUID. Verify
signer identity separately against the reviewed contact and committed
mailbox verification. Use all of the validated event and scope fields to
resolve the single private projection. A later event with a reused GUID
cannot resolve the projection attached to an earlier sequence.

Commit a scoped sensitive-access audit for the actor, exact resource and
purpose before opening or releasing private data. Enforce current
authorization at release and open only with the same T15 purpose and
independently resolved company key and context. Treat lookup or
authentication failures as evidence failures. A valid `unavailable`
projection records the original observation outcome. Keep private data
out of public journal exports, shared PDFs, Agent input and diagnostics.
The sealed document key stays in authorized browsers.

## Retention and disposal

Retain the private projection under the company's disclosed signing-record
retention rule and applicable holds. Analyze retention and holds
independently of guest-session expiration and the viewer analytics
lifecycle. An analytics purge has no authority over this table.

A future authorized disposal operation must recheck the exact record,
elapsed retention and holds under lock and commit a scoped disposal audit
with the removal of the encrypted payload. Preserve a durable opaque
tombstone that reserves the original attachment and resource ID, so
disposal cannot permit a replacement. Preserve the canonical journal rows,
opaque evidence references, digests and checkpoints. A later authorized
certificate read can report an unavailable address due to audited disposal
as distinct from missing or invalid evidence.

The migration uses existing PostgreSQL and T15 features. It adds no
configuration settings, dependencies or licence changes. The database
tests use synthetic fixtures rolled back within isolated Supabase.
