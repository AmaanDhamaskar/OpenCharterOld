# 0029 Standard signing envelope keys

| Field      | Value        |
| ---------- | ------------ |
| Status | accepted |
| Date | 2026-12-26 |
| Decided by | Orchestrator after [M4-T05 review](../reviews/tasks/M4-T05.md) |

## Context

SIG-4 requires a separate data key for each signing envelope. Standard envelopes use the existing
company key hierarchy for server access. SIG-5 reserves a browser-derived key for sealed envelopes.

## Decision

Keep `generateWrappedEnvelopeKey(companyKey, context)` and
`unwrapEnvelopeKey(companyKey, context, wrappedKey)` internal to the Node signing package. The
authorized caller supplies a 32-byte company key and resolves the expected context from the
company and envelope record. The context consists of `mode: "standard"`, `companyId`,
`envelopeId` and `keyVersion`. Both IDs are hyphenated GUIDs canonicalized to lowercase.
The key version identifies the envelope key revision and is a positive safe integer through
9,007,199,254,740,991. Resolve the mode and key version independently of the serialized wrap
before either operation. Both operations reject sealed mode and invalid contexts.

Generation uses Node.js `randomBytes` to create an independent 32-byte envelope key on each
call. The shared payload cipher derives a 32-byte wrapping key with HKDF-SHA-256, using the
company key as input keying material, `opencharter:envelope-key` as the UTF-8 salt, and the
following UTF-8 bytes as both the HKDF info and the AES-GCM associated data.

```text
opencharter:envelope-key:1:standard:<companyId>:<envelopeId>:<keyVersion>
```

The domain provides a separate key derivation context from the vault and agent payloads.
The format version is `1` and the key version uses unpadded decimal. AES-256-GCM uses a fresh
12-byte random nonce and a 16-byte authentication tag. The wrap contains exactly
`formatVersion`, `nonce`, `ciphertext` and `tag`. The byte fields are canonical unpadded
Base64url. Their encoded lengths are 16, 43 and 22 characters respectively. Both inputs that
carry record metadata require their declared own enumerable data fields. Each operation
returns a fixed error message on rejection and omits input values and error causes.
[Shared payload cipher decision](0008-document-encryption.md) · [Node.js 24 crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html)

## Configuration and lifecycle

Use the existing server-managed company key from [decision 0003](0003-company-key-wrapping.md).
The helper adds no environment variables or dependencies. It uses Node.js 24 and the existing
Zod 4.6.7 dependency (MIT) for validation.

Generation returns the new plaintext key and its wrap. Unwrap returns a fresh plaintext buffer
after authentication. Callers own those buffers and the input company key, and must clear keys they
hold with `fill(0)` in `finally` blocks after use. The helper clears the generated key if wrapping
fails. The shared cipher clears temporary derived keys and provisional plaintext. Cleanup
covers application-controlled buffers.

A future storage caller must persist only the wrap and the trusted record metadata, and keep
the original key revision and wrap together across retries of the same logical write.
Generation always creates a new key, so repeating it for an already encrypted envelope would
lose access to the contents if the original wrap were replaced. The caller enforces uniqueness,
authorization and any replay or rollback protection. Each derived wrapping key is limited to
2^32 random-nonce seals across all processes sharing that key.
[NIST SP 800-38D, section 8.3](https://csrc.nist.gov/pubs/sp/800/38/d/final)

## Recovery boundaries

Rewrapping the same company key under a replacement instance key preserves access to standard
envelopes. Replacing the company key itself requires a future migration to preserve existing
envelope data keys under the replacement company key. Restoring a standard envelope requires its
authenticated wrap, matching record metadata and the company key used for wrapping. A deployment
that loses the ability to recover that company key also loses access to the wrapped envelope key.
Sealed envelopes use the separate browser flow and have no recovery path through this helper.
Persistence, rotation, browser key derivation and encryption of envelope documents belong to later tasks.

## Alternatives considered

The shared cipher provides a purpose-specific derived key and canonical format using established
platform cryptography. Using the raw company key for AES-GCM would couple this use to the
company key's other encryption purposes.
