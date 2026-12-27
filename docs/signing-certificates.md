# Prepare an offline instance document seal certificate

An operator can prepare a dedicated self-signed certificate for a deployment. A separate
owner decision is required to select and activate a certificate. This setup command prepares
material for the proposed [offline owner activation procedure](signing-activation.md#owner-authorization),
which requires independent qualification evidence for every signed candidate commitment.
See the [preparation decision](decisions/0039-instance-certificate.md), the
[seal certificate policy](decisions/0041-certificate-policy.md) and the
[certificate replacement contract](signing-pdf.md#deployment-and-certificate-replacement).

## Prepare the runtime and protection

Use a dedicated unprivileged operator account on a trusted, offline Linux glibc host. Build or
transfer the checksum-pinned OpenSSL runtime by following [the runtime guide](signing-runtime.md).
Keep that installation read-only during preparation. The command rechecks the pinned version and
static linkage with the T18 verifier before invoking OpenSSL. Provision Python 3.11 or later,
Bash, GCC, binutils and coreutils for the local checks. The host needs procfs and a private local
filesystem that supports an atomic no-replace directory rename.

Use a password manager or secret provider that can generate and retain 32 random bytes encoded
as 64 lowercase hexadecimal characters. Supply that single value, optionally ending in one LF,
through descriptor 3. Use an operator-owned regular file or pipe with all group and other
permission bits cleared. A pipe needs a dedicated reader and its producer must close all write
ends to signal EOF. The command bounds the input length and read time with nonblocking reads and
rejects low-diversity and periodic values. Generate the value with the secret provider's random
generator and keep it out of shell variables, process environments, command arguments, terminal
output, histories and traces.

For example, with protection already provisioned in a private file, make a private parent
directory and pass the protection through descriptor 3. Run from the repository checkout with
absolute paths for the installation and destination.

~~~bash
mkdir -m 700 /srv/opencharter/operator-seals
env -i /usr/bin/python3 -I packages/signing/native/prepare-instance-certificate.py \
  /srv/opencharter/pinned-openssl /srv/opencharter/operator-seals/instance-01 \
  3</run/user/1000/private-secrets/document-seal
~~~

The immediate parent must already exist, be owned by the operator and have mode 0700. Use a fresh
directory name beneath it. Setup rejects symlinked destination components and preexisting files
or directories, including dangling destination links. Before the atomic no-replace rename,
setup reads back both staged files with the qualified OpenSSL library. It authenticates and
inspects the complete PKCS#12 bundle before selecting the key, checks the seal policy at the
operator host's current time and matches the bundled leaf to the
exact public PEM. If verification fails, setup removes the staged files.

## Prepare a compatible replacement bundle

For a separately prepared replacement, use the same passphrase format and PKCS#12 protection
as setup. The inspector accepts a complete PKCS#12 v3 file up to 64 KiB with a SHA-256 MAC
and exactly two authenticated safes, in either order.

- The data safe contains one shrouded PKCS#8 PrivateKeyInfo with no attributes and explicit
  ASN.1 NULL parameters for `rsaEncryption`. Use a two-prime RSA key. The inspector limits
  the modulus and private exponent to 4,096 bits, the public exponent to 32 bits and each
  prime and CRT component to 2,048 bits before import.
- The encrypted safe contains one to eight distinct X.509 certificates. Exactly one must match
  the key. For a CA-issued replacement, include its leaf, each issuing intermediate and the
  self-signed root. Certificate order in the bundle is immaterial.
- Both encrypted objects use PBES2 with AES-256-CBC and PBKDF2 HMAC-SHA-256. The MAC and
  both KDFs use 100,000 to 300,000 iterations and salts of 8 to 64 bytes. Use fresh salts.
- OpenSSL's optional `friendlyName` and `localKeyID` attributes are accepted once per bag
  with bounded lengths. Key-to-certificate matching uses the public key.

An independent exporter that supports these settings can produce a compatible bundle.
Use the qualified OpenSSL `pkcs12 -export` options `-keypbe AES-256-CBC`,
`-certpbe AES-256-CBC`, `-macalg sha256`, `-iter 100000` and `-macsaltlen 16`
to prepare a replacement. Deliver the protected bundle and its passphrase through separate
restricted channels. The inspector rejects unsupported algorithms and safe types, unprotected
keys, nested or unknown bags, trailing data and ambiguous certificate matches.
[Decision 0040](decisions/0040-bundle-inspection.md)

## Check seal eligibility

The native suitability check uses the inspected bundle inside the same private process. It
requires an unrestricted, consistent RSA leaf key of 3,072 to 4,096 bits with public exponent
65,537. The leaf must have critical `CA:FALSE` basic constraints and critical key usage limited
to `digitalSignature`. Every certificate must be valid at the selected time, including the
start of its validity interval and excluding its expiry. The supported certificate signature
algorithms are RSA PKCS#1 v1.5 with SHA-256, SHA-384 or SHA-512.

One self-issued leaf can qualify after its self-signature is verified. For a CA-issued leaf,
the supplied certificates must form one complete path. Each issuer must have critical CA
basic constraints, critical `keyCertSign` usage with optional `cRLSign`, and an unrestricted
RSA key of 2,048 to 4,096 bits with exponent 65,537. The check enforces path length and all
provided signatures, including the terminal CA's self-signature. It rejects missing issuers,
competing issuer names and unused certificates. The supported extension set is basic constraints,
key usage and optional noncritical subject and authority key identifiers with 1 to 64 bytes of
key ID. Authority key identifiers use the key ID form. CA-issued paths must satisfy OpenSSL
strict mode's requirements for these identifiers. Optional extensions outside this set,
including extended key usage and certificate policies, require a different qualified profile.

The check returns the 32-byte SHA-256 fingerprint of the leaf's DER on success. When comparing
with an existing pin, supply the exact 32 bytes and reject a mismatch before using the key.
The supplied root is used only to check the path's structure and signatures. Establish
deployment trust, issuer authorization and revocation policy separately. The check makes
no network requests and loads no system trust paths.

A future replacement workflow needs a dedicated short-lived, resource-limited process with
restricted memory and descriptor access and no network or core dumps. Use private descriptors
for the protected bundle, passphrase and results. Keep OpenSSL diagnostics private. Qualify
the resulting detached CMS size against the fixed PDF reservation before seeking a separate
owner activation decision. Setup adds no replacement command or setting.

## Outputs and custody

| File | Contents |
| --- | --- |
| instance-seal.p12 | One private key and its leaf certificate in a password-protected PKCS#12 bundle |
| instance-cert.pem | The public certificate for fingerprinting and independent verification |

Setup applies mode 0700 to the destination and mode 0600 to both files, even when an inherited
default ACL overrides the file creation umask. OpenSSL uses an unrestricted
3072-bit RSA key and a SHA-256 self-signature. The leaf has critical non-CA basic constraints and
critical digital-signature key usage. It is valid for 90 days from preparation on the operator
host. Check that host's clock and plan replacement before expiration. PKCS#12 uses PBES2 with
AES-256-CBC for the key and certificate, a SHA-256 MAC and 100,000 iterations.

OpenSSL runs with a clean environment and configuration. Before reading descriptor 3, setup
makes the Python process nondumpable and sets a hard and soft core limit that protects child
executables. The command refuses hosts with unreadable core configuration, socket collectors,
or a piped collector when the inherited hard limit of zero prevents setting Linux's one-byte
pipe guard. Use a trusted host with stable collector settings during preparation. Keep the host
and account dedicated to certificate operations and restrict access to process memory and
descriptors.

Setup holds the encrypted intermediate key in an anonymous file descriptor. It stops and reaps
qualification and OpenSSL subprocesses before removing unpublished scratch on failure, timeout
or handled HUP, INT and TERM. A completed atomic rename reports success if a handled signal
arrives afterward. After a power loss or an uncatchable interruption, inspect the private parent
for an unpublished `.opencharter-seal-*` directory and remove it under the operator account.
A staged bundle remains password protected.

Keep the bundle in restricted deployment custody and its passphrase in a separate secret store.
Restrict offline backups to authorized operators and store the public fingerprint in the owner's
change record. Repeat preparation with a fresh destination and passphrase for replacement. Keep
historical public certificates for verification and retire superseded private material according to
the deployment's custody policy.

A self-signed certificate can verify a cryptographic seal once the verifier trusts the exact
certificate through an independently established fingerprint or explicit policy. An external PDF
viewer may show an unknown issuer, and the certificate alone supplies no third-party confirmation
of the deployment's identity. The setup command has no application configuration, trust-store,
activation or document-signing interface.

Setup reuses the OpenSSL release and Apache-2.0 notices described in the
[runtime guide](signing-runtime.md#update-and-redistribution). It adds no package or lockfile
dependencies.

## Run the protected fixture tests

From the repository root on the qualified Linux host, use the same checksum-pinned OpenSSL
installation as the hosted signing job. Supply its prefix as the only argument to each suite.

~~~bash
python3 -I scripts/signing/test-certificate-isolation.py
python3 -I scripts/signing/test-instance-certificate.py /path/to/pinned-openssl
bash scripts/signing/test-bundle-inspection.sh /path/to/pinned-openssl
bash scripts/signing/test-certificate-policy.sh /path/to/pinned-openssl
~~~

The suite drivers apply the setup command's collector-aware guard before creating or reading
fixtures. They make the parent nondumpable and lower both core limits so the protection survives
exec. A file collector can run with a zero inherited hard limit. A pipe collector needs the
Linux one-byte recursion guard, so the suite refuses a pipe collector with a zero inherited hard
limit. The suites fail with a fixed message if collector settings are unreadable or unsupported,
or if the guard cannot be applied. Use a qualified host with stable collector settings. The tests
leave host settings untouched.

Fixture output and child diagnostics stay private. The synthetic isolation controls check
unavailable, unsupported, file and pipe configurations and verify inherited limits after exec.
They inject markers into both child output streams, including through the instance setup
launcher, and check the exact public diagnostics for successful and failed children.

The suites defer HUP, INT and TERM while assigning child cleanup. On interruption or timeout
they stop and reap the child and its descendants before removing the private temporary workspace.
The setup driver receives TERM first so it can clean up its own subprocesses. The suite reaps
any remaining descendants, including those in separate sessions. A synthetic control interrupts
child launch and checks that the child, its descendant and the workspace are gone. The suites reuse Python's standard library and the qualified OpenSSL
release and licence described above. There is no additional test configuration or dependency.
