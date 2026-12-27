# 0058 Require data-free SQL failures for private signing writes

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T87 review](../reviews/tasks/M4-T87.md) |
| Milestone | M4 |
| Task | [M4-T87](../tasks/M4/M4-T87-signing-sql-diagnostics.md) |

Keep all private signing and consent writes behind a single scoped server
command boundary. Native PostgreSQL errors can describe rejected rows or
keys, including ciphertext, verifiers, digests and crossed references.
Fixed errors in individual guards, including T71 and T77, cover only
their own rejection paths.

Use a dedicated call login with execute-only access to the authorized
operations. Bind bounded requests with the PostgreSQL extended protocol.
Validate and apply private writes inside an exception-protected transaction
boundary and report fixed outcomes. Qualify physical sessions and logging
sinks for errors before function entry and through commit. Require
confirmed commit or a scoped durable receipt before releasing results or
replaying uncertain effects. Preserve tenant locks, RLS and immutable
history. [Write boundary and verification plan](../signing-sql-privacy.md#required-write-boundary)

Grant writer access only after the transport, roles, server profile,
application redaction and rollback/retry paths pass isolated qualification.
T87 documents the boundary and exercises existing diagnostics with
rollback-only synthetic fixtures. [T88](../tasks/M4/M4-T88-signing-service-authority.md)
