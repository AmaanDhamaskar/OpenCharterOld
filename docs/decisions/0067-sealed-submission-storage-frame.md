# 0067 Sealed signer-private storage frames

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-28 |
| Decided by | Orchestrator after [M4-T97 review](../reviews/tasks/M4-T97.md) |
| Task | [M4-T97](../tasks/M4/M4-T97-sealed-submission-storage-frame.md) |

## Context

The signing service needs to check the exact encrypted draft and opening
for one immutable private submission. T30 protects them in a
signer-specific browser scope. T96 uses them to authenticate the exact
reviewed values against the blinded commitment.

## Decision

Wrap the four fields of each T30 payload with one versioned binary
encoding per purpose. Offsets are zero-based.

| Offset | Bytes | Contents |
| --- | ---: | --- |
| 0 | 4 | Marker `4f 43 53 46` (ASCII `OCSF`) |
| 4 | 1 | Storage version `01` |
| 5 | 1 | T30 profile `03` |
| 6 | 1 | Kind `01` for `private-field-submission`, `02` for `private-commitment-opening` |
| 7 | 4 | Ciphertext length including tag, unsigned big-endian |
| 11 | 16 | Exact T30 salt |
| 27 | 12 | Exact T30 nonce |
| 39 | N | Exact T30 ciphertext with its original appended 16-byte tag |

Submission ciphertext length is 17 to 4,194,320 bytes. Opening
ciphertext length is exactly 48 bytes. The header length and measured
frame size must agree, and the independently selected purpose must match
the kind byte. The codec accepts exactly the four T30 wrapper fields,
checks fixed backing memory and bounds before allocating byte copies, and
rejects unsupported markers, versions and trailing bytes.

Use platform [SHA-256](https://www.w3.org/TR/WebCryptoAPI/#sha) over the
entire frame, including marker, versions, purpose, length, salt, nonce,
ciphertext and tag. The digest is lowercase hexadecimal at the helper
boundary. An illustrative submission with ciphertext `fcfd` and a
16-byte tag is represented by the following single byte string.

```text
4f43534601030100000012000102030405060708090a0b0c0d0e0f101112131415161718191a1bfcfd202122232425262728292a2b2c2d2e2f
```

## Consequences

The service verifies both exact records against independently authenticated
receipt facts and resolved resource identities, then releases them
together under the [private storage contract](../signing-submission-storage.md).
T96 remains the browser's authenticated opening and commitment check. The
new framing uses the existing T30 protection and preserves the distinct
[shared PDF storage format](0048-sealed-pdf-storage-frame.md). No new
dependencies, configuration, package exports or licences are required.
The implementation, tests and documentation are AGPL-3.0-or-later.
