# 0032 Browser cryptography for sealed envelopes

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-26 |
| Decided by | Orchestrator after [M4-T08 review](../reviews/tasks/M4-T08.md) |
| Task | [M4-T08](../tasks/M4/M4-T08-sealed-browser.md) |

## Context

Senders and approved recipients need to open the same sealed content in
independent browsers. The deployment holds ciphertext and public parameters.
Users share the passphrase out of band. The signing authority, common document
scope and delivery controls come from [decision 0027](0027-signing-boundaries.md).

## Decision

Derive a non-extractable, 256-bit AES-GCM key with platform Web Crypto and
PBKDF2-HMAC-SHA-256. Profile 1 accepts exactly 600,000 iterations. This uses
OWASP's published PBKDF2-HMAC-SHA-256 work factor and fits the built-in
`SubtleCrypto.deriveKey()` API in secure browser contexts. Fixing the iteration
count per version also puts a hard ceiling on work requested by public
metadata. A future profile change requires a new version and an explicit
reader for each supported version.
[OWASP guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#pbkdf2) ·
[Web Crypto PBKDF2](https://w3c.github.io/webcrypto/#pbkdf2)

Generate the public salt separately for every new immutable envelope revision.
The public parameter record has exactly three fields.

| Field | Profile 1 value |
| --- | --- |
| `version` | Integer 1 |
| `iterations` | Integer 600000 |
| `salt` | 16 bytes from `crypto.getRandomValues()`, serialized as exactly 32 lowercase hexadecimal characters |

The passphrase input is exact UTF-8 from a JavaScript string. Accept 20 to
1,024 UTF-8 bytes, reject unpaired UTF-16 surrogates, and preserve whitespace
and Unicode code points without normalization. The length guard bounds input
and provides no entropy estimate. Generate the passphrase independently for
each sealed envelope with at least 128 bits of randomness. A base64url encoding
of 16 uniformly random bytes is one example. Public parameters and ciphertext
allow offline passphrase guessing, so short, human-chosen or reused phrases
are unsuitable.

Use the following byte encodings. All GUIDs use canonical lowercase
8-4-4-4-12 hexadecimal form. The revision is a decimal integer in
1 through 2,147,483,647 with no leading zero. The allowed purposes are
`document`, `field-submission` and `final-output`.

```text
PBKDF2 salt = UTF8("opencharter:sealed-envelope:kdf:1:<companyId>:<envelopeId>:<revision>:") || HEX_DECODE(salt)
AES-GCM AAD = UTF8("opencharter:sealed-envelope:payload:1:<companyId>:<envelopeId>:<revision>:<purpose>:<resourceId>")
```

The resource ID names the exact immutable artifact, such as a document
version, field submission or final output. The reader supplies the expected
context from its authorized record. The encrypted payload carries only the
format version, 12-byte nonce and ciphertext with the appended 16-byte
authentication tag. Accept a plaintext length of 1 byte through 16 MiB and
the corresponding ciphertext length including the tag. Accept bounded
non-shared `Uint8Array` views and use their exact byte ranges. Validate
parameters, bindings and byte lengths before platform key import or derivation.
Report generic failures to seal or open.

Generate a fresh 96-bit nonce with `crypto.getRandomValues()` for every
encryption, including retries. The delivery integration must keep the total
number of encryptions per key across all browsers within the random-IV
limit of 2³². Use a full 128-bit GCM tag and return plaintext only after
successful authentication. The distinct KDF and payload domains isolate
sealed data from standard signing and other OpenCharter ciphertext.
[NIST SP 800-38D §§5.2.1.1, 8.2.2–8.3](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf) ·
[Web Crypto AES-GCM](https://w3c.github.io/webcrypto/#aes-gcm)

## Consequences

Each operation derives a key in the calling browser, with only the usage
needed for that operation. It keeps the key inside Web Crypto and clears
temporary passphrase bytes and encryption input copies where the code owns
them. JavaScript strings and caller-owned plaintext are the caller's
responsibility. The primitive has no persistent state, browser storage,
network, logging or runtime configuration. It adds no dependency or licence
change. It is internal to the signing package. Browser integration and
database inspection are separate tasks.

If the passphrase is lost, the ciphertext cannot be recovered through the
deployment. Keep an authorized copy of the passphrase, public parameters and
ciphertext and verify recovery in a trusted browser. Origin and delivered
browser code integrity remain necessary. See the [sealed mode contract](../signing.md#sealed-mode).

## Alternatives considered

Argon2id is OWASP's preferred password hashing algorithm. It would need a
third-party implementation for this browser flow. The task requires native
Web Crypto. A deployment key or deployment-managed recovery copy would let
the deployment open sealed files and conflict with the sealed content boundary.
