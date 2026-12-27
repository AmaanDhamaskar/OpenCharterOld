# 0049 Standard PDF storage frame

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T70 review](../reviews/tasks/M4-T70.md) |
| Proposed by | M4-T70 executor |
| Task | [M4-T70](../tasks/M4/M4-T70-standard-pdf-frame.md) |

## Context

Private storage needs a byte-for-byte identity for each original, normalized,
candidate and final standard PDF. The existing envelope payload helper protects
these artifacts with the authorized envelope key and its authenticated context.
Storage should measure the exact encrypted representation independently in Node
and PostgreSQL.

## Decision

Frame version 1 stores the format 1 wrapper defined in
[ADR 0031](0031-standard-envelope-payloads.md) and
[ADR 0037](0037-standard-pdf-artifacts.md). Use the following offsets into one
binary frame. Offsets are zero-based.

| Offset | Size in bytes | Contents |
| --- | ---: | --- |
| 0 | 4 | Standard PDF marker `4f 43 53 50` (ASCII `OCSP`) |
| 4 | 1 | Frame version `01`, representing wrapper format 1 |
| 5 | 12 | Exact decoded nonce |
| 17 | 16 | Exact decoded authentication tag |
| 33 | Remaining bytes | Exact decoded ciphertext through the end of the frame |

The marker is reserved for standard PDF storage. The sealed profile uses its
own format. Frame length determines ciphertext length. No auxiliary fields
or alternate representations are defined. Codec input accepts the exact
four wrapper fields with canonical unpadded Base64url strings. Codec output
restores those fields and preserves all original authenticated bytes.

Only the `input-pdf`, `normalized-pdf`, `seal-candidate` and `sealed-pdf`
purposes are eligible. Resolve the expected purpose and the remaining plaintext
allowance for the relevant ordered set separately. The ciphertext length is
the plaintext length and must be positive. It may be at most the minimum of
the format 1 payload ceiling, the corresponding
[T29 ceiling](../signing-limits.md) and the remaining allowance. The first two
ceilings coincide at 8 MiB for originals and 24 MiB for the other standard
PDF artifacts. Include the complete `/Contents` token in candidate and final
artifact lengths. Include the fixed 33-byte overhead when limiting storage
reads and writes.

Apply standard SHA-256 to the entire frame, including the marker and version.
The Node helper returns the digest as 64 lowercase hexadecimal characters.
PostgreSQL can use `sha256(bytea)` and `encode(..., 'hex')` over the same data.

## Interoperability vector

This synthetic framing fixture uses nonce `AAECAwQFBgcICQoL`, tag
`EBESExQVFhcYGRobHB0eHw` and ciphertext `-_8`. Its 35 exact frame bytes in
hexadecimal and their independently computed SHA-256 are shown in order.

```text
4f43535001000102030405060708090a0b101112131415161718191a1b1c1d1e1ffbff
7febfeb92ae37a9e6234b3907b649c18e93f1e3f6ec7a474924bd9ed8c60a943
```

The vector qualifies encoding and measurement. Authenticated round trips use
the original envelope payload cipher and synthetic PDFs.

## Consequences

Persist the frame privately with its independent ciphertext version and
trusted immutable artifact mapping. Verify live authority, exact source and
review eligibility, current key version and the applicable attempt and
issuance receipt as described in the
[storage and release guide](../signing-payloads.md#private-pdf-storage-frame).
Match the stored frame digest before the explicit authenticated open with the
original expected context. Maintain separate PDF whole-file, seal coverage
and issuance token digests. Do not expose ciphertext or digests in logs, search
or agent tools.

This storage representation uses Node.js 24 platform APIs and the existing
standard payload helper. It adds no settings, dependencies or licence changes.
The code is AGPL-3.0-or-later and the existing Zod dependency is MIT.

## Alternatives considered

Hashing a JSON representation would require a separate canonicalization
contract with PostgreSQL for property order and string encoding. The binary
frame gives both runtimes fixed offsets and a single exact ciphertext span.
