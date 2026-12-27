# Qualify the detached CMS seal

The private native qualification library implements the detached CMS portion of
[`pdf-seal-v1`](signing-reservation.md) using the [pinned OpenSSL 3.5.10 runtime](signing-runtime.md)
and the [offline certificate policy](signing-certificates.md#check-seal-eligibility).
The hosted signing job exercises the library exclusively with disposable synthetic material.

## Inputs and output

In one isolated process, authenticate and inspect the complete protected PKCS#12 bundle using
the T24 library. Apply the T25 leaf, key and full supplied chain policy at the selected time.
Require the independently recorded 32-byte SHA-256 fingerprint of the selected leaf's DER.
Resolve that pin from the authorized certificate version, separate from the bundle being checked.
The qualification fixture derives its pin by encoding and hashing the expected public leaf
before constructing the bundle.

The library accepts exactly 32 binary bytes of precomputed SHA-256 and the fixed seal profile.
It initializes detached binary SignedData with `CMS_sign_ex`, adds one unrestricted RSA
signer with explicit SHA-256 and `CMS_CADES | CMS_NOSMIMECAP`, then finalizes the original digest
with `CMS_final_digest`. It checks the detached profile, leaf and supplied certificate set,
RSA PKCS#1 v1.5 and SHA-256 identifiers, signed content type, signing time,
exact `messageDigest` and the SHA-256 `SigningCertificateV2` leaf binding. The CMS signing time
records the issuer's local clock. The signing events supply the separately authenticated
approval and consent times.
[Precomputed digests](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/CMS_final.pod)
· [Signer setup](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/CMS_add1_signer.pod)

The capacity is 32,768 decoded bytes for the entire DER object, including the selected
certificate path. Measure the complete encoding before serializing it, and require the final
binary DER length to match. Qualify each candidate certificate and exact supplied chain
before activation, allowing for encoding widths across its intended lifetime. Enforce the
same bound again for every operation. An oversized result requires a compatible certificate
and chain within the existing reservation. The native result contains only the complete DER
and its length. Failures clear the result and discard the native error queue. The library
frees its CMS, ESS, certificate references and encoding resources. The caller clears the
borrowed bundle and input buffers and clears successful output after use.

## Run the qualification

Use an installed [qualified Linux OpenSSL prefix](signing-runtime.md#build-and-qualify).
The harness uses Python 3.11 or later, GCC, binutils and Linux anonymous file descriptors.

```bash
python3 -I scripts/signing/test-cms-qualification.py "$work/openssl"
```

The harness generates self-signed and replacement keys and paths in memory, protects them in
disposable PKCS#12 fixtures and exercises T24 inspection and T25 pin matching. It also checks
invalid inputs, a substituted pin, certificate expiry and an eligible path whose certificates
alone exceed the capacity. The fixture process exits before the verifier runs. The pinned CLI
inspects each CMS in a separate keyless process, verifies the exact original synthetic binary
message, checks the CAdES binding with the explicit synthetic anchor and rejects missing or
changed content. Private pipes and anonymous descriptors carry the test bytes. Before generating fixture data,
the runner applies the [offline setup's collector guard](signing-certificates.md#outputs-and-custody).
It makes the parent non-dumpable and sets an inherited core limit that blocks supported file
and pipe collectors after exec. It refuses unreadable or unsupported collector configurations.
The runner requires a trusted Linux host with stable core collector settings. Hosted controls
simulate collector configurations and check that a synthetic crash after exec produces no
core dump.

The runner checks the fixture and verifier arguments, environments and privately captured
diagnostics for the disposable password and digest. Synthetic controls exercise those checks.
The runner reports fixed outcomes, removes its private build scratch and keeps private
qualification data out of paths, logs and uploaded artifacts.
This adds no application settings or dependencies. OpenSSL retains its Apache-2.0 notices.
[Runtime notices](signing-runtime.md#update-and-redistribution)

## Requirements for the later worker

Successful qualification neither activates a certificate nor authorizes document issuance.
A later private worker must resolve the credential from worker-only custody and acquire a
fenced attempt from locked, company-scoped authority records. Recheck live approval, authority,
revocation, expiry, grants and the exact active certificate version at claim, before each
slot and before publication. Resolve the ordered slot, frozen candidate, expected digest,
profile, leaf pin and attempt from the immutable approved manifest and linked evidence.
Keep the original frozen evidence prefix and the subsequent confirmation receipts tied to the
same manifest. Give the native process only the authorized binary digest, eligible bundle
material and bounded operation context through private IPC. Isolate key access from the
borrowing application process, other jobs, browsers, the Agent and the keyless verifier.
Deny document access and network, and bound CPU, memory, time, descriptors and output.
Terminate and clean up the isolated process on failure or cancellation.

Serialize the exact DER into the [T19 reservation](signing-reservation.md) and hash the
entire 65,538-byte token with its delimiters and zero padding. Commit the authorized
covered-byte digest, profile, certificate version and leaf fingerprint, manifest, slot,
exact DER and canonical token digest as private, immutable issuance evidence. Fence retries
to the same authorization and slot, recover an exact committed result on replay and discard
uncommitted output. Prevent superseded attempts from writing, delivering or publishing.
Release only the complete authorized result set to the designated assembler with current
authority and committed access evidence. Independently verify the emitted coverage, CMS
integrity and exact issuance token against the authenticated slot receipt.
[Worker and assembly contract](signing-pdf.md#manifest-and-issuance)
