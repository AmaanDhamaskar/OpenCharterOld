# 0008 Document payload encryption

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-12 |
| Decided by | orchestrator |

## Context

The worker stores document versions and derivatives with per-company encryption under
[decision 0007](0007-record-vault.md). A stored payload must fail authentication if it is moved
to another company, document, version, or purpose.

## Decision

`@opencharter/signing` exports `sealDocumentPayload(companyKey, context, plaintext)` and
`openDocumentPayload(companyKey, context, envelope)` through its Node-only package entry point.
`companyKey` is the 32-byte key from `generateCompanyKey` or `unwrapCompanyKey`. The trusted
`DocumentEncryptionContext` contains exactly `companyId`, `documentId`, `versionId`, and `purpose`.
The first three are hyphenated UUIDs and are canonicalized to lowercase. Purpose is one of
`original`, `pdf`, `text`, or `suggestions`, as defined by `DocumentPayloadPurpose`. The same
functions also accept `DocumentDecisionEncryptionContext` for the `decision` purpose. It requires
those four fields plus `decisionId`, `proposalIndex`, `action`, and `actorId`. The two additional
IDs are also hyphenated UUIDs canonicalized to lowercase. `proposalIndex` is an integer from 0
through 127 and `action` is `confirm`, `correct`, or `dismiss`. Each context requires exactly its
declared fields. [Decision 0011](0011-term-decisions.md)

The worker supplies the context from the authorized record and operation before it decrypts.
Seal accepts a `Uint8Array` and open returns a `Buffer` only after authentication. Callers encode
text or JSON as UTF-8 before sealing.

- Construct the associated data as UTF-8 from
  `opencharter:document-payload:1:<companyId>:<documentId>:<versionId>:<purpose>`.
  For `decision`, append `:<decisionId>:<proposalIndex>:<action>:<actorId>` and encode the index
  in decimal without padding. The four document purposes retain their original associated data.
- Derive a 32-byte AES key with HKDF-SHA-256. Use the company key as input keying material, the
  public UTF-8 string `opencharter:document-payload` as salt, and the associated data as `info`.
  The domain separates vault payloads from other uses of the company key. The format version and
  context separate each derived key. [Node.js HKDF API](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptohkdfsyncdigest-ikm-salt-info-keylen)
- Encrypt with AES-256-GCM using that derived key and associated data, a fresh 12-byte nonce from
  `randomBytes` on every seal, and a 16-byte authentication tag.
  [Node.js crypto API](https://nodejs.org/docs/latest-v24.x/api/crypto.html)
- Store the JSON object `{ "formatVersion": 1, "nonce": ..., "ciphertext": ..., "tag": ... }`.
  The last three values are canonical, unpadded Base64url strings. The nonce uses 16 characters,
  the tag uses 22 characters, and the ciphertext has the same byte length as the plaintext.
  `MAX_DOCUMENT_PAYLOAD_BYTES` bounds each payload to 0–8 MiB inclusive, corresponding to
  0–11,184,811 ciphertext characters. Open checks the encoded length before decoding and rejects
  extra fields, alternate encodings, unsupported versions, and authentication failures.
  [Node.js Buffer API](https://nodejs.org/docs/latest-v24.x/api/buffer.html#buffers-and-character-encodings)
- Validate boundary inputs with the existing Zod 4.6.7 dependency (MIT). Check the native spans of
  company keys and plaintext, and pass fixed-length views to crypto. Cryptography uses the
  existing Node.js 24 runtime. The API adds no dependencies or environment variables. Failures
  use a fixed message per operation and omit input values and underlying causes.

## Consequences

The worker keeps plaintext company keys in memory and stores only the M0 wrapped key envelopes.
Each operation derives a key locally and clears the raw derived key bytes on exit. Open clears
temporary plaintext buffers on success and authentication failure. The worker owns the lifetime of
the supplied company key, the input plaintext, and the returned plaintext. Rewrapping the same
company key under a new `APP_ENCRYPTION_KEY` keeps existing document payloads readable. Replacing
the company key itself requires resealing its payloads. The master key lifecycle and rotation
procedure follow [decision 0003](0003-company-key-wrapping.md).

Each derived key is subject to the random-nonce limit of 2^32 seals across all processes using that
key. [NIST SP 800-38D, section 8.3](https://csrc.nist.gov/pubs/sp/800/38/d/final)
