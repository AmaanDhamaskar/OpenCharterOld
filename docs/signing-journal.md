# Signing journal encoding

[Decision 0030](decisions/0030-signing-event-chain.md) specifies the exact
version 1 event bytes shared by PostgreSQL and the signing verifier.
`opencharter_private.canonical_signing_event_bytes` produces UTF-8 JSON in
the specified key order. `opencharter_private.signing_event_digest` returns
the 32-byte PostgreSQL SHA-256 of that entire byte sequence. Both take the
same typed inputs. PostgreSQL renders UUIDs as lowercase hyphenated text,
positive integers as decimal, and the two binary commitments as lowercase
hex. The UTC projection and explicit formats keep the bytes independent
of session time zone, date style and bytea output settings.

## Input and access boundaries

The helpers enforce version 1, the event and principal vocabulary, the
required fields, signed 32-bit sequence bounds from 1 through 2,147,483,647,
and 32 bytes for each commitment. Instants must fall in Gregorian AD
years 0001 through 9999 in UTC and have exact millisecond precision.
Validation errors use a single generic diagnostic. PostgreSQL converts
text representations to typed values before the helpers run. Any
integration accepting a serialized event must check the original date,
UUID, integer and digest representations before converting them. The
trusted writer should select a UTC instant at millisecond precision and
use that same value for hashing and storage.

The schema and function privileges restrict calls to the database owner.
The anonymous, authenticated, API connection and shared worker roles have
no execute grant. The functions run with the caller's privileges and use
a fixed search path. The inputs contain only opaque IDs, commitments and
the required event metadata. Sensitive contact, proof and document
details belong in the protected evidence flow for the referenced record.
[Signing authority and content boundaries](decisions/0027-signing-boundaries.md)

## Writer and verifier responsibilities

The journal writer must resolve the exact tenant, envelope, immutable
review, principal, authorized source commitment and evidence from
trusted records. Check current authority and event eligibility. Allocate
the sequence and link the previous digest under the serialized envelope
head. The first event uses sequence 1 and a 32-byte zero predecessor.
Subsequent events use the preceding digest. Time selection and link
validation belong to the writer.

The verifier checks the committed prefix against a separately trusted
head and event count. Recipient identity, lifecycle authorization and
certificate trust require their respective evidence checks.
[Decision 0030](decisions/0030-signing-event-chain.md#verification-and-privacy)

The migration uses built-in PostgreSQL features and adds no configuration,
dependencies or licence changes. The isolated database suite checks both
published vectors and owner and role controls with synthetic fixtures.
