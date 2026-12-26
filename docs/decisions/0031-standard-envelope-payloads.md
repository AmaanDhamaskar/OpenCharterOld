# 0031 Authenticated standard envelope payloads

| Field      | Value      |
| ---------- | ---------- |
| Status | accepted |
| Date | 2026-12-26 |
| Decided by | Orchestrator after [M4-T07 review](../reviews/tasks/M4-T07.md) |

## Context

SIG-4 and SIG-9 require private standard signing and secure send payloads under
the envelope key. SIG-7 requires restricted certificate and audit data. SIG-5
keeps sealed-mode content within a separate browser key boundary. One envelope
can carry multiple resources with different access scopes and immutable reviews.

## Decision

Keep the seal and open operations internal to the Node signing package. Use the
authorized standard envelope's 32-byte data key from
[decision 0029](0029-standard-envelope-keys.md) as input to the
[shared payload cipher](0008-document-encryption.md).

Derive a 32-byte AES key with HKDF-SHA-256, using UTF-8
`opencharter:envelope-payload` as salt and the following UTF-8 bytes as info and
AES-GCM associated data.

```text
opencharter:envelope-payload:1:standard:<keyVersion>:<companyId>:<envelopeId>:<reviewRevisionId>:<resourceId>:<purpose>
```

Use unpadded decimal for the key version and lowercase hyphenated GUIDs. The
purpose is one of `input-pdf`, `entered-fields`, `sealed-pdf`, `certificate`
and `private-metadata`. The fixed order and restricted fields give each scope a
single encoding. Domain separation keeps the derived key independent of Vault,
Agent and key-wrapping uses. The shared cipher supplies AES-256-GCM, a fresh
12-byte nonce, a 16-byte authentication tag and the existing four-field JSON
representation with canonical unpadded Base64url. Each derived key remains
subject to the limit of 2^32 random-nonce seals across all processes sharing it.
[Node.js 24 crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html) ·
[NIST SP 800-38D, section 8.3](https://csrc.nist.gov/pubs/sp/800/38/d/final)

The [payload guide](../signing-payloads.md) defines the five purpose limits,
record scope and clearing responsibilities. The 8 MiB input and 24 MiB output
limits match the [PDF processing profile](../signing-pdf.md). Smaller limits
bound each field, certificate and metadata record independently. Open selects the
limit from the trusted purpose before decoding any ciphertext. The shared cipher
validates the native span of byte inputs and bounds the decoded allocation.
This task uses Node.js 24 and the existing Zod 4.6.7 dependency (MIT). It adds
no configuration, dependencies or licence changes.

## Consequences

The same authorized key can protect different payloads while the ciphertext
authenticates the key version, company, envelope, review, exact resource and
purpose. A valid ciphertext alone cannot establish the current resource, user
authority or access scope. Persist only ciphertext, necessary record identifiers
and the wrapped key, and determine which revision to open through the authorized
storage path. Recovery requires the matching key wrap and trusted context.
The browser sealed-mode key and the server key for sealed delivery routing remain
outside this helper.
