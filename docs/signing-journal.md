# Signing journal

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

The encoding helpers enforce version 1, the event and principal vocabulary, the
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

## Private append

`opencharter_private.append_signing_event` runs with invoker rights and is
available to the database owner. The private journal has deny policies for
each operation and explicit ACL revokes, including for the shared service
role. There are no public, browser, Agent or worker entry points. The event
table rejects updates and deletes with unconditional history triggers.
Its statement-level history trigger also guards truncation.

Pass the tenant, envelope and exact immutable review GUID, the event type,
principal kind and ID, the 32-byte source commitment and the opaque
evidence ID. The member ID identifies a current same-tenant membership
row. The recipient ID can be any UUID stored as an assignment ID, including
the nil UUID. It must match the assignment in the exact tenant, envelope
and review. The calling operation resolves and authenticates a service
principal, checks live authority and lifecycle eligibility, and selects
the authorized source and evidence. Store evidence separately as an
immutable, authenticated encrypted record. The event schema carries only
the opaque evidence reference and the canonical fields. Keep contacts, IP
details, field values, credentials and document bytes in their protected
channels. Issuance, evidence persistence, idempotency and lifecycle
decisions belong to the integrating operations.

The writer locks the stable `signing_envelopes` row by `(company_id, id)`.
It chooses the database clock time at UTC millisecond precision after
acquiring the lock, calls the reviewed digest helper and adds one event.
It advances the stored head and returns `event_count` and `head_digest`
in the same transaction. Commit related state and evidence in that
transaction. Rollback restores both the previous head and the event set.
Callers running at higher isolation levels should retry the entire
transaction if PostgreSQL returns a serialization failure.

The first event uses sequence 1 and a 32-byte zero predecessor. A null
head pair represents an empty journal with count zero. Foreign keys bind
each later event to the exact predecessor sequence and digest in the same
tenant and envelope, and bind the head to its exact event. The sequence
runs across reviews. Order by sequence even when the database clock
moves backward. Advancing the live head also updates the envelope's
normal modification timestamp.

## Checkpoints and verification

Capture the returned head and count as part of the independently
authenticated evidence that freezes a signing prefix or completes an
envelope. Use that checkpoint only after the transaction commits. Keep
the checkpoint independent of future reads of the mutable live head.

Read a journal prefix using the exact `company_id` and `envelope_id` and
`sequence <= event_count`, ordered by sequence. Each event carries its
own immutable review GUID. Recompute each digest from the canonical
fields, compare it with the stored digest, and verify exact scope,
contiguous sequence, predecessor links and the separately expected head
and count. A later append extends the chain while the same bounded query
continues to verify the earlier checkpoint. Recipient identity, lifecycle
authorization and certificate trust require their own evidence checks.
[Decision 0030](decisions/0030-signing-event-chain.md#verification-and-privacy)

The migration uses built-in PostgreSQL features and adds no configuration,
dependencies or licence changes. Isolated rollback-only suites check the
published vector bytes, stored journal digests, append and rollback,
detached verification and the owner and role controls with synthetic
fixtures.

## Concurrent verification

The [hosted verify workflow](../.github/workflows/verify.yml) runs
`bash scripts/db/signing_journal_races.sh` with the prepared, pinned Supabase
PostgreSQL image. It starts a disposable database with a private Unix socket,
no network and synthetic fixtures. The observer waits until PostgreSQL reports
that the first append is blocking the second. It checks the committed snapshot
before release and verifies the exact ordered events, their canonical digests,
predecessors and stored head against the append receipts after both commit. A
second race rolls back a fully staged append and verifies that the waiter reuses
its sequence and extends the last committed digest. A different tenant can append
and retain its own genesis during contention even when the envelope and review
IDs coincide.

A separate run forces a failure with one writer paused and the other blocked.
The driver checks that both runs remove their own container and temporary files.
The race suite uses the existing Docker and PostgreSQL setup with bounded waits,
fixed diagnostics and no new dependencies, licence changes or application
settings. Replay and recovery for individual signing effects need their own
integration tests.
