# Signing envelope storage

The signing service will use two tables in `opencharter_private`.
`signing_envelopes` holds the stable tenant and envelope GUID, purpose, mode,
lifecycle state and, for standard envelopes, the wrapped envelope key.
`signing_envelope_reviews` records each immutable review reference, its
32-byte commitment and, for sealed reviews, public derivation parameters.
The purpose values match the [envelope plan](signing-plan.md).
[Signing authority](signing.md) · [Decision 0027](decisions/0027-signing-boundaries.md)

## Identity and review references

- Reference a header by `(company_id, id)`. Its company, envelope GUID,
  purpose, mode, key version, wrap and creation time are immutable.
- Reference an exact review GUID for signing events with
  `(company_id, envelope_id, id)`. Resolve the positive review number for
  sealed payloads with `(company_id, envelope_id, revision_number)`.
  The review number is an integer from 1 through 2,147,483,647. Both
  references identify the same immutable row. Use the four-column key
  `(company_id, envelope_id, id, revision_number)` whenever supplying
  both forms. The header uses that key for its current review pointer.
- A new header begins in `draft`. The pointer is empty in `draft` and
  required for `reviewed`, `sent`, `completed`, `declined`, `revoked` and
  `expired`. Secure send uses viewer access and has no signer decline state.
  Later operations move the pointer to a new immutable review when reviewed
  inputs change. Historical review rows and their bindings are retained.

## Key and metadata boundaries

A standard header points to the canonical key row for its own company.
The positive `key_version` through 9,007,199,254,740,991 is independent of
review numbering. Store the unmodified version-1 JSON wrap from
`generateWrappedEnvelopeKey` in `wrapped_envelope_key`. The SQL constraints
validate its shape and canonical encoding. Key authentication and context
binding occur in the signing package. Persist the same wrap and key version
across retries for the same envelope. [Standard key format](decisions/0029-standard-envelope-keys.md)

A sealed header carries neither a standard key version nor a wrap. Each
sealed review carries exactly the browser's `{version, iterations, salt}`
public parameters. Version 1 fixes the work factor at 600,000 iterations
and represents the 16-byte salt as 32 lowercase hexadecimal characters.
Sealed content and its browser-derived key stay outside these tables and
outside the server's key hierarchy. [Sealed key format](decisions/0032-sealed-browser-crypto.md)

Persist only opaque identifiers, bounded state and version data, the review
commitment and the applicable key metadata here. Later delivery records
require their own server-protected metadata projection, including encrypted
mailbox and identity evidence. Keep that projection separate from sealed
content and its key scope. Keep plaintext documents, field values, recipient
addresses, raw capabilities, passphrases and unwrapped keys out of persistence.

## Access and lifecycle enforcement

All four RLS policies deny direct access. Explicit revokes clear default
table grants for public access, browsers and the shared worker role, including
the worker's RLS bypass. The migration owner can verify the schema in the
isolated database. The migration exposes no API and grants no signing
permissions to existing Agent routines or workers.

Future private signing operations must derive actor and tenant from verified
authority, lock the tenant-qualified header and exact review, and check the
requested transition, current authority, revocation and expiry. They must
check the reviewed source and linked approval versions and commit the effect
with the applicable decision, audit and idempotency receipt. A stored state
or review pointer alone carries no approval or dispatch authority. Recipients,
documents, fields, delivery metadata, events and service RPCs follow in
separate tasks.

This migration requires no configuration, dependencies or licence changes.
The rollback-only suite uses synthetic rows in isolated Supabase and exercises
the schema as an owner, browser roles and the shared worker role.
