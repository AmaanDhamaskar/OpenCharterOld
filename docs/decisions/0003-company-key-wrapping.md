# 0003 Company data key wrapping

| Field      | Value        |
| ---------- | ------------ |
| Status     | accepted     |
| Date       | 2026-12-12   |
| Decided by | orchestrator |

## Context

ADM-2 requires deployment secrets to come from the environment. SIG-4 uses per-company keys for
document encryption. The stored representation of a company key must resist reading, tampering and
substitution across companies if someone gains access to its stored ciphertext.

## Decision

- Load `APP_ENCRYPTION_KEY` on the server from the environment. It must be 32 random bytes encoded
  as canonical standard Base64 with padding. `loadMasterKey` keeps the decoded key inside a
  Node.js `KeyObject` and returns the wrap and unwrap operations. [Node.js crypto documentation](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptocreatesecretkeykey-encoding)
- Generate each 32-byte company key and each 12-byte wrap nonce independently with Node.js
  `randomBytes`. Wrap with AES-256-GCM and a 16-byte authentication tag. [Node.js crypto documentation](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptorandombytessize-callback)
- Authenticate the UTF-8 encoding of `opencharter:company-key:<formatVersion>:<masterKeyVersion>:<companyId>`
  as associated data. The versions use
  decimal integers and the company UUID uses lowercase hyphenated text. Callers supply the
  trusted company ID from their authorized tenant context for both operations. [Node.js crypto documentation](https://nodejs.org/docs/latest-v24.x/api/crypto.html#ciphersetaadbuffer-options)
- Store `formatVersion` (currently `1`), `masterKeyVersion`, `nonce`, `ciphertext` and `tag` in the
  envelope. The last three fields use canonical, unpadded Base64url. Treat the two version fields
  as public metadata. Reject malformed envelopes, unknown format versions, mismatched master key
  versions and failed authentication with the same error message.
- Authenticate the GCM tag before copying the company key for the caller. `unwrapCompanyKey` clears
  its temporary plaintext buffers on success and on error. The caller owns the returned `Buffer`
  and clears it with `fill(0)` in a `finally` block after use. This cleanup covers only buffers the
  application controls. [Node.js crypto documentation](https://nodejs.org/docs/latest-v24.x/api/crypto.html#decipherfinaloutputencoding)
- Use master key version `1` by default. Assign each replacement master key a distinct positive
  safe integer and pass it to `loadMasterKey`. The master key version identifies which configured
  key can open an envelope. The format version identifies the algorithm and encoding.
- Validate the key boundaries with Zod 4.6.7 (MIT). Wrapping and document encryption use the same
  validation for the company key. It rejects detached and out-of-bounds views and passes exactly 32
  native bytes to crypto in a fixed-length view. The cryptographic operations use Node.js primitives.
  [Zod API](https://zod.dev/api) · [Document encryption decision](0008-document-encryption.md)

## Consequences

A rotation can unwrap each existing company key under its old master key and rewrap the same company
key under the replacement with a fresh nonce. Data encrypted under the company key remains readable
through the rewrapped key. The rotation procedure must retain the old master key until existing
envelopes have been rewrapped and applicable backups can be restored. M9 owns the procedure. M0
delivers the key format and wrapping operations.

The random-nonce construction limits each master key to 2^32 wraps across all processes sharing
that key. [NIST SP 800-38D, section 8.3](https://csrc.nist.gov/pubs/sp/800/38/d/final)

## Alternatives considered

The architecture already selects AES-256-GCM. Its associated data support lets the wrapper
authenticate the company and version metadata together with the encrypted key in one operation.
