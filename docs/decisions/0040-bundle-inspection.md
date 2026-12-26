# 0040 Inspect authenticated PKCS#12 bundles before key selection

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-26 |
| Decided by | Orchestrator after [M4-T24 review](../reviews/tasks/M4-T24.md) |
| Task | [M4-T24](../tasks/M4/M4-T24-bundle-inspection.md) |
| Related | [0028 PDF sealing](0028-signing-pdf-tools.md), [0039 instance certificates](0039-instance-certificate.md) |

## Context

The qualified OpenSSL release provides `PKCS12_parse`, which can select the first matching
key and certificate and skip types outside its convenience API. Replacement material needs
an unambiguous structure and limits on work controlled by the container. A file authenticated
by its supplied passphrase can still contain unsupported or conflicting data.
[OpenSSL parse contract](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/PKCS12_parse.pod)

## Decision

Use the statically linked OpenSSL 3.5.10 public APIs and the
[operator profile](../signing-certificates.md#prepare-a-compatible-replacement-bundle).
Limit input to 64 KiB and the passphrase to the setup format of 64 lowercase hexadecimal
characters. Require a complete version 3 PFX and a SHA-256 MAC using the PKCS#12 KDF.
Validate the MAC parameters before invoking the KDF. After authentication, require one data
safe containing one shrouded RSA PrivateKeyInfo and one encrypted safe containing up to eight
distinct X.509 certificates. Key and certificate encryption use PBES2 with AES-256-CBC,
a 16-byte IV and PBKDF2 HMAC-SHA-256. Accept an omitted PBKDF2 key length or an explicit
32-byte key length. Require salts of 8 to 64 bytes and 100,000 to 300,000 iterations per
operation. These bounds include the existing exporter and cap the work of a single inspection
even when OpenSSL repeats authentication and decryption during parsing.

Check safe and bag boundaries and the full contents of opaque encodings. For each key,
require a PKCS#8 version-zero PrivateKeyInfo with no attributes and an `rsaEncryption`
AlgorithmIdentifier with explicit NULL parameters. Require a version-zero PKCS#1
RSAPrivateKey with exactly eight positive components and no otherPrimeInfos. Before
`PKCS12_parse`, bound the integer magnitudes to 512 bytes for the modulus and private
exponent, 4 bytes for the public exponent and 256 bytes for each prime and CRT component.
This bounds the imported structure to the two-prime profile before OpenSSL decodes the key.
[PKCS#1 key syntax and algorithm identifier](https://www.rfc-editor.org/rfc/rfc8017#appendix-A)

Permit only bounded singleton OpenSSL bag attributes `friendlyName` (BMPString, up to 128 bytes)
and `localKeyID` (octet string, up to 64 bytes). Require exactly one certificate to match the
key independently of these attributes. Reject duplicate certificates and unsupported leaves,
bags and safes according to these structural rules.
[PKCS#12 APIs and parameter types](https://github.com/openssl/openssl/blob/openssl-3.5.10/include/openssl/pkcs12.h.in)

Return a fixed failure status. Clear owned passphrase and plaintext buffers, release OpenSSL
resources and discard the library error queue at the process boundary. The caller owns its
input and the returned objects on success.

## Consequences

Use the inspector in offline setup while retaining the staged PEM match and existing key checks.
Future callers need process memory, CPU and wall-clock limits, disabled core dumps, restricted
descriptors and an offline secret boundary, including for temporary allocations inside
OpenSSL. Key strength and consistency, certificate policy and chain evaluation, and activation
remain separate tasks. OpenSSL retains its Apache-2.0 notices and the change adds no dependencies.
[Qualified runtime and notices](../signing-runtime.md#update-and-redistribution)

## Alternatives considered

Calling `PKCS12_parse` directly fails to enforce the structural and work bounds. Accepting legacy
password protection or arbitrary authenticated content adds formats that setup does not need
and raises the cost of verifying replacement material.
