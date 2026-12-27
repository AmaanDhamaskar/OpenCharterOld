# 0047 Commit to the exact approved Governance consent

| Field       | Value                                                                    |
| ----------- | ------------------------------------------------------------------------ |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T66 review](../reviews/tasks/M4-T66.md) |
| Proposed by | M4-T66 executor                                                          |
| Task        | [M4-T66](../tasks/M4/M4-T66-consent-revision-commitment.md)                 |

## Context

[Decision 0044](0044-governance-consent-revisions.md) requires a private 32-byte
commitment on every pending Governance consent revision. Signing must compare
the exact approved content and director requirements with that independently
stored commitment before permitting signing use.

## Decision

Use platform SHA-256 over a bounded, domain-separated, versioned ASCII
encoding. Bind the company, approval, subject, revision ID and revision number,
source mode and count, both required directors with exact UTC microsecond
appointment versions, and the complete set of approved immutable sources.
Sort the director and source sets by their own identifiers. The review defines
its own immutable document and recipient order.

In standard mode the tenant-qualified immutable Vault version binds the
approved content. In sealed mode bind the private upload, source and artifact
versions and the digest of the exact authenticated ciphertext representation.
Use the private protected service and the transaction and validation
steps in the [commitment contract](../signing-consent-commitment.md).
Verify against the independently resolved pending revision under lock.
Require separate authority for the review, sending, signatures and closure.

## Consequences

Persist the exact 32 bytes in the existing private T52 field. A future encoding
change needs explicit version dispatch and compatibility with existing records.
Keep commitments and all projections out of public receipts, logs and Agent
inputs. There is no configuration or dependency change.

## Alternatives considered

Hashing signing review data would give the review control over what Governance
authorized and would tie consent to a particular delivery order. Hashing
sealed plaintext would expose a fingerprint of confidential content.
