# 0048 Sealed PDF storage frame

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T69 review](../reviews/tasks/M4-T69.md) |
| Task | [M4-T69](../tasks/M4/M4-T69-sealed-pdf-frame.md) |

## Context

The authorized browser and private signing service need to identify the
same encrypted PDF bytes independently. T65 records an immutable consent
source binding. It uses the digest of the exact ciphertext representation
and retains separate opaque upload and ciphertext version identities.

## Decision

Frame version 2 serializes the original profile 2 payload from
[ADR 0036](0036-sealed-resource-bindings.md). Offsets are zero-based. The
table uses `N` for the length of the plaintext and of the ciphertext
before the appended tag.

| Offset | Bytes | Contents |
| --- | ---: | --- |
| 0 | 4 | Sealed PDF marker `4f 43 53 4c` (ASCII `OCSL`) |
| 4 | 1 | Frame version `02`, representing T20 profile 2 |
| 5 | 12 | Exact nonce |
| 17 | N | Exact ciphertext |
| 17 + N | 16 | Exact appended authentication tag through the end of the frame |

The fixed overhead is 33 bytes. Frame length determines `N`. The codec
requires `N` to be positive and at most the lowest of the T20 ceiling,
the corresponding [T29 ceiling](../signing-limits.md) and the independently
supplied allowance for the remaining PDF bytes in the ordered set. Those
per-artifact ceilings are 8 MiB for `document` and 16 MiB for
`normalized-pdf`, `seal-candidate` and `final-output`. The purpose is
selected from authorized metadata and authenticated by T20. The codec
accepts exactly three wrapper fields and writes a single binary
representation. It rejects other markers and versions, including the
[standard PDF frame](0049-standard-pdf-storage-frame.md). The profile 1
compatibility path retains its original representation.

Measure the entire frame with platform
[Web Crypto SHA-256](https://www.w3.org/TR/WebCryptoAPI/#sha).
The helper returns the digest as 64 lowercase hexadecimal characters.
PostgreSQL can apply `sha256(bytea)` to the same bytes. Store the
resulting 32 digest bytes in the private T65 field.

## Interoperability vector

This synthetic fixture uses nonce `000102030405060708090a0b`, ciphertext
`fbff` and an illustrative tag `101112131415161718191a1b1c1d1e1f`.
The first line is the complete 35-byte frame in hexadecimal. The second
line is its SHA-256 digest.

```text
4f43534c02000102030405060708090a0bfbff101112131415161718191a1b1c1d1e1f
d72c118b1d9b5fdf175b748a6faad712c50c7234d7d13723a9ee20829853c2b5
```

## Consequences

Check the independent expected digest against the measured frame before
using the artifact. Recheck the immutable upload and exact artifact version
under current authority. The [resource contract](../signing-sealed-resources.md#private-storage-frame)
requires browser authentication with the original T20 context and
independent verification of the opened PDF. The private service measures
ciphertext identity without access to the plaintext or browser key.

The frame adds no configuration, dependencies, licence changes or package
exports. It uses Web Crypto and the existing AGPL-3.0-or-later codebase.

## Alternatives considered

A JSON wrapper would require defining canonical serialization and
re-encoding the nonce and ciphertext for both JavaScript and PostgreSQL.
The binary frame preserves the exact authenticated bytes at fixed offsets.
