# 0025 History release resource state

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-25 |
| Decided by | Orchestrator after [M3-T133 review](../reviews/tasks/M3-T133.md) |
| Task | [M3-T133](../tasks/M3/M3-T133-history-release-snapshot.md) |

## Context

The private history worker needs to check that resource state stays consistent
across its audited evidence reads. It also needs a final observation tied to
the exact verified registration, committed audit, journal head and run status.
The database can identify changes in Vault metadata, Equity revisions, manual
obligation membership and closure receipts without sending assistant content.

## Decision

Represent the observed resource state as a lowercase hexadecimal SHA-256 digest
using PostgreSQL's built-in `sha256(bytea)`. Encode the database's JSONB
representation of the versioned array as UTF-8. The array contains the company,
run, request and audit UUIDs, the head and status, the bounded resource
selection, and its ordered database state. The `opencharter.history.release.v1`
label identifies the representation. Use the same selector order across calls.

The worker uses the digest only for equality within one release attempt.
T105 independently authorizes each call and confirms the audit. T127 checks
decrypted assistant evidence. T126 verifies closure receipts against the
authenticated journal. The closure snapshot carries the exact T123 receipt
for that verification. Keep digests and receipts private to the worker.

## Consequences

A 64-character digest lets the worker compare the full bounded state without
receiving document titles or a list of private resource identifiers. The
representation is tied to this database implementation and release contract.
Changes to its serialization or ordered state require a new version label.
The observation applies at the database snapshot. Later commits can change
resources, and a digest cannot establish whether a state changed and returned
to the same representation between reads. The existing version, revision
and immutable decision fields give the comparison its continuity guarantees.

The digest provides no authentication or secrecy guarantee. Resource and viewer
authorization come from the existing scoped checks. Use the result only within
the authorized worker flow and keep it out of logs and browser responses. The
decision adds no secret, storage, extension or dependency.

## Alternatives considered

A response containing all selected state would require sending document
metadata and the complete list membership to the worker. Holding resource locks
across the worker's audited reads would require a transaction spanning worker
requests. The digest keeps the comparison in the existing commit-only request
flow.

[History release contract](../agent-history-release.md)
