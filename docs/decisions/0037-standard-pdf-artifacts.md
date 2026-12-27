# 0037 Standard review and candidate PDF payloads

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T28 review](../reviews/tasks/M4-T28.md) |
| Task | [M4-T28](../tasks/M4/M4-T28-standard-artifacts.md) |

## Context

A standard envelope can hold four PDF artifacts for the same reviewed
document slot. The source, approved rendition, frozen candidate with a blank
reservation and completed artifact serve different operations. Each needs a
distinct authenticated purpose even if the same resource GUID is supplied.

## Decision

Extend the internal Node standard payload helper in
[ADR 0031](0031-standard-envelope-payloads.md) with `normalized-pdf` for the exact
reviewed rendition and `seal-candidate` for the exact frozen candidate. Keep
format 1, its four stored fields, the existing HKDF salt and the complete
associated data layout. Each new purpose occupies the existing purpose field
in both the HKDF info and the AES-GCM associated data.

```text
opencharter:envelope-payload:1:standard:<keyVersion>:<companyId>:<envelopeId>:<reviewRevisionId>:<resourceId>:<purpose>
```

Use the caller's authorized envelope key and trusted expected context.
Authenticate one exact resource GUID in the specified tenant, envelope, review
and key version. Each new purpose uses the 24 MiB per-artifact output cap
from [M4-T29](../signing-limits.md). The source's 8 MiB cap and completed
artifact's 24 MiB cap use the same processing limits. Select the cap from the
trusted purpose before decoding ciphertext and enforce it before encryption
output allocation. The candidate limit counts the full empty reservation.

## Consequences

Existing `input-pdf`, `entered-fields`, `sealed-pdf`, `certificate` and
`private-metadata` payloads use the same scopes, limits and recovery process.
The [standard payload guide](../signing-payloads.md#authorized-artifact-mapping)
requires trusted metadata to bind each resource version to its document, source
version, slot, and applicable attempt and issuance receipt. It also covers live
authority and audited release, ordered set limits, cleanup and transient
bitmaps. Sealed browser processing follows the separate
[sealed finalization decision](0033-sealed-finalization.md).

The internal helper uses Node.js 24 and the existing Zod 4.6.7 dependency (MIT).
This change adds no configuration, dependencies or licence changes.
