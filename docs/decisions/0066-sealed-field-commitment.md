# 0066 Sealed signer field commitments

| Field      | Value                                                                 |
| ---------- | --------------------------------------------------------------------- |
| Status     | proposed                                                              |
| Date       | 2026-12-28                                                            |
| Task       | [M4-T96](../tasks/M4/M4-T96-sealed-field-commitment.md)                 |

## Context

The signer and designated assembler need to verify the exact reviewed
private values before candidate confirmation and assembly. T30 protects
the private draft and its commitment opening under the signer-specific
browser secret. Values such as dates and checkbox states can be guessed
if the service receives a hash of the values alone.

## Decision

Use platform SHA-256 over the fixed domain, fresh 32-byte secret opening
and bounded [version 1 encoding](../signing-private-fields.md#commitment-inputs-and-encoding).
Bind the independently verified T79 commitment, reviewed plan, exact
scope and immutable artifact identities to all T17 values. Protect the
draft and opening with [T30 profile 3](0038-sealed-private-submissions.md).
Verify both records against the independently authenticated receipt and
plan before returning any field values. Keep the signer secret and
opening within the approved browser custody path.

## Consequences

The service binds the versioned digest and opaque records to the
signature receipt and enforces exact immutable mappings and authorized
recovery. The browser verifies the commitment and uses the checked
values for the separate visible mark comparison. Exact recovery uses the
stored receipt and records. Changes require fresh identities and a new
confirmation. Authorization, storage and user interfaces remain
integration work. The helper uses Web Crypto and the existing
MIT-licensed Zod dependency. Code, tests and documentation are
AGPL-3.0-or-later. There are no new dependencies or deployment settings.
