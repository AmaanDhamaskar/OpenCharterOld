# 0041 Qualify seal keys and certificate paths offline

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-26 |
| Decided by | Orchestrator after [M4-T25 review](../reviews/tasks/M4-T25.md) |
| Task | [M4-T25](../tasks/M4/M4-T25-certificate-policy.md) |
| Related | [0028 PDF sealing](0028-signing-pdf-tools.md), [0039 instance certificates](0039-instance-certificate.md), [0040 bundle inspection](0040-bundle-inspection.md) |

## Context

An authenticated PKCS#12 container can still carry an unsuitable key or an invalid certificate
path. The selected leaf must also match the fingerprint used to authorize a later seal. Setup
uses a self-signed certificate, while an operator can independently prepare a CA-issued leaf.

## Decision

After [bundle inspection](0040-bundle-inspection.md), use the same qualified OpenSSL 3.5.10
process for the [restricted document-seal profile](../signing-certificates.md#check-seal-eligibility).
Require a matching private key and leaf using `X509_check_private_key`. Use OpenSSL provider
public, private and pairwise validation after applying the inspected two-prime RSA key bounds.
Require certificate version, key strength, signature algorithms, validity and a strict
extension allowlist before verifying the path. Consume each allowed extension's complete DER
and reject duplicates. Apply the supplied evaluation time to every certificate.
[Key matching](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/X509_check_private_key.pod)
· [Key checks](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/EVP_PKEY_check.pod)

Check a self-issued leaf's self-signature directly. For a replacement path, require one issuer
per child by its distinguished name and require all supplied certificates to participate.
Verify the terminal CA's self-signature. Verify the complete path in strict mode with a new
store that contains only that terminal CA. Compare the path OpenSSL used to the full supplied
path. Never load default trust paths or fetch missing issuers.
[Path verification](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/X509_verify_cert.pod)
· [Verification parameters](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/X509_VERIFY_PARAM_set_flags.pod)

Derive the leaf fingerprint using `X509_digest` with SHA-256 over its DER. A pinned evaluation
requires the supplied 32-byte fingerprint to match. Return only the fingerprint on success,
and clear output on failure. Keep key material in the private process and discard the OpenSSL
error queue at the boundary.
[Certificate digest](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/X509_digest.pod)

## Consequences

Offline setup applies this policy before publishing and keeps its exact staged PEM check.
Operators need a compatible certificate and, for a CA-issued replacement, the whole path
including its root. The suitability result carries no trust, issuer authorization or
revocation verdict. Qualify the maximum detached CMS size against the PDF reservation and
record the deployment owner's activation separately before any use for sealing.

The hosted signing job tests disposable protected bundles, invalid profiles and path
constraints, and mismatched fingerprints on the pinned runtime. OpenSSL retains its
Apache-2.0 notices. This change adds no dependencies or application settings.
[Qualified runtime and notices](../signing-runtime.md#update-and-redistribution)

## Alternatives considered

Allowing an incomplete path would leave the highest supplied CA's signature unchecked.
Loading a system trust store would make outcomes depend on the host. The private operation
needs a reproducible suitability check and can leave trust decisions to the deployment.
