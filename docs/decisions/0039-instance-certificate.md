# 0039 Offline instance certificate preparation

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-26 |
| Decided by | Orchestrator after [M4-T23 review](../reviews/tasks/M4-T23.md) |
| Task | [M4-T23](../tasks/M4/M4-T23-instance-certificate.md) |
| Related | [0028 PDF preparation, digital seals and verification](0028-signing-pdf-tools.md) |

## Context

SIG-6 requires a replaceable instance document seal certificate. Decision 0028 selects a
dedicated RSA document certificate and defines a separate policy for trusting the resulting
seal. Offline preparation gives the operator a certificate to present for an owner decision.

## Decision

Use the [qualified OpenSSL 3.5.10 runtime](../signing-runtime.md) with a clean configuration
to create an unrestricted 3072-bit RSA key and a SHA-256 self-signed leaf. Use a 90-day
certificate lifetime to bound the validity of each prepared leaf and give operators a regular
replacement interval. Set critical non-CA basic constraints and critical digital-signature key
usage. Publish the public certificate and a PKCS#12 bundle together into a fresh operator-owned
destination. Apply PBES2 with AES-256-CBC for both key and certificate encryption and a SHA-256
MAC with 100,000 iterations for encryption and integrity. Require the operator to generate
32 bytes with a secure random source and encode them as 64 lowercase hex characters. Accept
the passphrase through a bounded, private file descriptor and keep it separately from the bundle.
[OpenSSL PKCS#12 options](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man1/openssl-pkcs12.pod.in)

Before reading protection material, disable dumpability for Python and constrain the core limit
inherited by child executables. For ELF file dumps, one byte is below the kernel's minimum.
Linux also reserves exactly one byte to suppress piped core collection. Accept an existing zero
hard limit with a file-based core pattern. Reject socket collectors, unreadable core patterns and
piped collectors when the one-byte limit cannot be set. The operator uses a trusted Linux host
with stable collector settings during setup.
[Linux pipe and file handling](https://github.com/torvalds/linux/blob/v6.18/fs/coredump.c#L876-L997) ·
[ELF minimum](https://github.com/torvalds/linux/blob/v6.18/fs/binfmt_elf.c#L100)

## Consequences

The owner approves activation separately. Reviewers establish trust through an independent
fingerprint or explicit deployment policy. Operators protect the bundle and passphrase in
separate custody, retain historical public certificates and plan replacement before expiration.
The command uses the existing runtime and its Apache-2.0 redistribution notices.
[Operator procedure](../signing-certificates.md)
