# 0036 Sealed shared PDF resource bindings

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T20 review](../reviews/tasks/M4-T20.md) |
| Task | [M4-T20](../tasks/M4/M4-T20-sealed-resource-bindings.md) |

## Context

The accepted browser primitive supports three purposes in profile 1.
[ADR 0033](0033-sealed-finalization.md) requires dedicated rendition and
candidate contexts, with shared key scope limited to approved PDF artifacts.

## Decision

Shared PDF payloads use profile 2. Keep the public key parameters record
and passphrase handling from [ADR 0032](0032-sealed-browser-crypto.md),
including parameter version 1, random salt and the fixed work factor.
Use the same platform PBKDF2-HMAC-SHA-256 and AES-256-GCM with separate
profile 2 key and payload domains. The key is scoped to the company, envelope
and exact review. The authenticated data further binds the selected artifact.

The following strings are exact UTF-8. Canonicalize GUIDs to lowercase
hyphenated form and serialize integers in decimal without leading zeros.

```text
identity = <companyId>:<envelopeId>:<revision>:<reviewRevisionId>
artifact = <purpose>:<resourceId>:<documentId>:<documentSlot>:<sourceVersionId>
PBKDF2 salt = UTF8("opencharter:sealed-envelope:kdf:2:" + identity + ":") || HEX_DECODE(salt)
AES-GCM AAD = UTF8("opencharter:sealed-envelope:payload:2:" + identity + ":" + artifact + suffix)
```

The suffix is empty for `document` and `normalized-pdf`. It is
`:<finalizationId>` for `seal-candidate` and
`:<finalizationId>:<issuanceReceiptId>` for `final-output`.
The payload contains version 2, a fresh 12-byte random nonce and ciphertext
with the appended 16-byte authentication tag. Apply ADR 0032's total nonce
budget per key across browsers. Generate new artifact GUIDs with Web Crypto.
[Web Crypto randomUUID](https://www.w3.org/TR/WebCryptoAPI/#Crypto-method-randomUUID)

## Consequences

Profile 1's original encodings, purposes and recovery remain available to
explicit legacy callers. Profile 2 uses an explicit reader and fails closed
on profile mismatch. The [resource contract](../signing-sealed-resources.md)
defines the remaining authenticated metadata, authorization and verification
work. The candidate manifest refers to the candidate ciphertext after
encryption, which avoids requiring a manifest digest during candidate
encryption. A final payload directly authenticates the receipt identity.
Verify the receipt's contents separately before accepting an export.

The profile requires browser Web Crypto and the existing Zod dependency
(MIT). There are no new dependencies, licences, public exports or deployment
settings. Sealed mode stays off by default.
