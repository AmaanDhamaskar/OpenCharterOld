# 0020 Agent payload encryption

## Context

Durable agent history and graph checkpoints can contain private company records. Each encrypted
payload must authenticate the exact company, run, payload and producer-defined purpose before a
worker can read it.

## Decision

Use `sealAgentPayload(companyKey, context, plaintext)` and
`openAgentPayload(companyKey, context, envelope)` from the Node-only `@opencharter/signing` package.
The fixed context fields are `companyId`, `runId`, `payloadId` and `purpose`. The IDs are hyphenated UUIDs
and are canonicalized to lowercase. The allowed purposes are `input`, `output`, `tool-request`,
`tool-result` and `checkpoint`. Each plaintext is a `Uint8Array`. Encode text or structured state to
bytes before sealing. Open returns a caller-owned `Buffer` after authenticating the tag.

The caller resolves the company through the authenticated session or trusted job, verifies the run
belongs to that company, and unwraps the corresponding 32-byte company key under the independently
resolved company ID. Assign each payload a unique server-generated UUID before sealing and keep that
identity stable across retries of the same logical write. When opening, resolve the expected payload
ID from the authorized history or checkpoint record and take the purpose from the operation. Resolve
all expected identities independently of the envelope, model output and untrusted content.
Authenticate and authorize each access under the run's current access rules, including privileged
item visibility. Enforce any replay or rollback protection when accessing storage. Allocate a new
payload ID for each logical payload and checkpoint revision.

The shared authenticated-encryption implementation follows [decision 0008](0008-document-encryption.md).
For agent payload format 1, use these UTF-8 bytes as AES-GCM associated data and HKDF info.

```text
opencharter:agent-payload:1:<companyId>:<runId>:<payloadId>:<purpose>
```

Derive a 32-byte key with HKDF-SHA-256, with the company key as input keying material and the public
UTF-8 string `opencharter:agent-payload` as salt. Use AES-256-GCM, a fresh 12-byte nonce from Node.js
`randomBytes` for each seal and a 16-byte authentication tag. The separate salt and associated data
domain isolate this use of the company key from the document and term decision formats.

Store `formatVersion` (the number 1), `nonce`, `ciphertext` and `tag` as the four JSON fields.
Encode the nonce, ciphertext and tag as canonical unpadded Base64url. The nonce is 16 characters and the tag is 22.
The limit is 8 MiB of raw plaintext and ciphertext per envelope, inclusive of empty payloads. The
corresponding ciphertext limit is 11,184,811 encoded characters, checked before decoding. Apply
any narrower operation or storage limit separately. Both context and envelope require their declared
own enumerable data fields. Rejected values, unsupported versions and authentication failures
produce a fixed message for each operation without logging inputs or exposing error causes.

## Configuration and lifecycle

Use the existing server-side `APP_ENCRYPTION_KEY` configuration and company key lifecycle from
[decision 0003](0003-company-key-wrapping.md). Rewrapping the same company key preserves readability.
Rotating the company key requires resealing the payloads encrypted with it. The shared implementation
clears the derived key and temporary plaintext buffers it controls. Callers own and clear the
unwrapped key and plaintext buffers they hold.

There are no new dependencies. Validation uses the existing Zod 4.6.7 dependency (MIT).
Cryptography uses the existing Node.js 24 runtime and its built-in crypto and buffer modules.
Each derived key is subject to the limit of 2^32 random-nonce seals across all processes.
[NIST SP 800-38D, section 8.3](https://csrc.nist.gov/pubs/sp/800/38/d/final)
