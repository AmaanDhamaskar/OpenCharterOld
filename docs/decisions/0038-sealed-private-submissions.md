# 0038 Browser encryption for signer-private submissions

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T30 review](../reviews/tasks/M4-T30.md) |
| Task | [M4-T30](../tasks/M4/M4-T30-private-submissions.md) |

## Context

Every approved signer can open the shared PDFs. Each signer and the
assembler designated in the approved review also need to open that signer's
exact field submission and the openings for its private commitments.
[ADR 0033](0033-sealed-finalization.md) requires separate browser-held key
material for that content.

## Decision

Use private profile 3 with a separately generated 32-byte signer secret and
Web Crypto HKDF-SHA-256 and AES-256-GCM. The browser generates a fresh 16-byte
public HKDF salt and a fresh 12-byte GCM nonce for every seal operation.
Import the signer secret as non-extractable HKDF material and derive a
non-extractable AES key for one operation with only its required usage.
Use a 16-byte authentication tag. Each immutable record contains exactly
`version` (3), `salt`, `nonce` and `ciphertext` including its tag.
[Web Crypto HKDF](https://w3c.github.io/webcrypto/#hkdf) ·
[Web Crypto AES-GCM](https://w3c.github.io/webcrypto/#aes-gcm)

Validate the context supplied by the caller before the key import. All IDs
use lowercase hyphenated GUIDs after validation. The envelope revision is
decimal without leading zeros and ranges from 1 through 2,147,483,647.
The assignment ID is the reviewed signer's `recipientId`. The
`assemblerId` identifies the approved assembler principal. The binding and
cryptographic domains are exact UTF-8 when passed into Web Crypto.

```text
binding = <companyId>:<envelopeId>:<revision>:<reviewRevisionId>:<recipientId>:<assemblerId>:<submissionId>:<purpose>:<resourceId><suffix>
HKDF salt = salt (16 raw bytes)
HKDF info = UTF8("opencharter:sealed-private:kdf:3:" + binding)
AES-GCM AAD = UTF8("opencharter:sealed-private:payload:3:" + binding)
```

For `private-field-submission`, the suffix is empty. Its plaintext is
UTF-8 JSON for the [validated draft](../signing-fields.md), serialized
without whitespace between tokens. The object keys in order are
`companyId`, `envelopeId`, `reviewRevisionId`, `recipientId`, `entries`.
Entries follow reviewed order, with keys `fieldId`, `kind`, `value`.
Use the JavaScript `JSON.stringify` encoding and a 4 MiB byte limit,
which accommodates the existing 1,024-field and per-value bounds. The
reader validates the authenticated values against the pinned plan and
requires the exact serialization.

For `private-commitment-opening`, the suffix is `:<openingId>` and the
plaintext is exactly 32 random bytes of commitment blinding material. Each
opening is its own immutable resource and binds to its exact submission
and the receipt's opening identifier. The caller resolves the committed
association and separately verifies the commitment against the opened
values. Requiring explicit purpose and identity isolates the two private
records from one another and from both [legacy profile 1](0032-sealed-browser-crypto.md)
and [shared PDF profile 2](0036-sealed-resource-bindings.md).

## Consequences

The [private fields contract](../signing-private-fields.md) specifies
independent key custody, loss and replacement, and audited access before
release. The browser helper checks format, bounds, and authenticated context.
The signer and assembler workflow supplies the pinned review, current
authority and receipt verification. The platform crypto and existing Zod
(MIT) are sufficient. There are no new dependencies or deployment settings.
Source and tests are AGPL-3.0-or-later.

## Alternatives considered

The shared passphrase is available to every approved signer. An independent
high-entropy signer secret provides a smaller custody scope, and HKDF fits
that input. PBKDF2 remains the published derivation for shared passphrases.
