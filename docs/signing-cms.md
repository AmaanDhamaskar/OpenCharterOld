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

## Qualify the exact receipt for an authored PDF

The separate [CMS receipt workflow](../.github/workflows/signing-cms-receipt.yml) runs on native
Linux x86-64 and arm64 with Node 24.23.0, the checksum-pinned OpenSSL runtime and the pinned
Temurin and PDFBox tools. After installing the [qualified OpenSSL prefix](signing-runtime.md#build-and-qualify),
run these commands from the repository root with a Java 21 compiler and a private scratch parent
outside the repository.

```bash
pnpm --filter @opencharter/signing install --frozen-lockfile
python3 -I scripts/signing/test-cms-receipt.py "$work/openssl" \
  --javac /path/to/jdk-21/bin/javac --work-parent "$work"
```

The T54 writer freezes one synthetic PDF. A disposable native fixture takes its 32-byte
covered digest and an ephemeral bundle password over a private pipe. It creates one eligible
synthetic leaf and calls the T37 implementation twice. A fixture-only link-time clock supplies
two distinct signing times. The fixture destroys its private material before returning public
results and exits before assembly or keyless verification.

T19 and T58 embed each exact CMS result. T40 and T62 compare the reopened files and agree
on the complete covered ranges and the canonical reservation length. The qualification
independently extracts each DER from the corresponding file, verifies detached CMS over
the actual covered bytes with the expected leaf and checks the distinct signing times.
The offline trust controls exercise a deliberately supplied synthetic anchor and reject
the same leaf when the trust store is empty.

Each export passes T41 against its own receipt after T20 encryption and authenticated open.
The substitution control encrypts the second export as a fresh artifact under the first
artifact's context and reports the substitute's correct whole-file hash. It retains the
first receipt and requires `verification_failed` because its exact token digest differs.
Retrieval of the first artifact and its retry both pass. Additional controls reject a
covered-byte change, nonzero padding, lowercase hex spelling and an appended revision.
Both PDF readers also reject a reservation containing a space between DER byte pairs,
even though it decodes to the same verified CMS and leaves the covered bytes intact.

The runner applies the T46 Linux core collector and process cleanup protections before
creating fixtures. The T63 private writer pipe has a 20-second deadline, a 2 MiB
response limit in memory and a 160 KiB limit per decoded PDF. The stalled control
waits indefinitely in the child and must reach the reader deadline. The oversized
control writes past its test limit and can exit cleanly within the test deadline.
The reader must instead return the fixed failure, kill and reap the child and close
its pipe before that deadline. The receipt launcher allows 25 seconds per process,
64 KiB of stderr, and up to 2 MiB of stdout for Node or 320 KiB for the native fixture.
See the [PDFBox download limits](signing-pdfbox.md#repeat-the-qualification) for
the qualification's shared transfer budget, deadlines and retry policy.
Direct probes of the launcher
used for issuance and verification check clean results, private diagnostic sentinels,
timeouts, and stdout and stderr limits. The failure probes check fixed diagnostics and
confirm that the child is terminated and reaped and its pipes are closed on timeout
and overflow. Issuance and verification use bounded private pipes and anonymous
descriptors. The workflow deletes its scratch directories and publishes no fixture artifacts.

There are no new application settings or dependencies. The runtime notices cover
[OpenSSL](signing-runtime.md#update-and-redistribution) and
[Temurin and PDFBox](signing-pdfbox-coverage.md). The existing PDF writer retains its MIT licence.

## Qualify the checked two-director standard set

Run the same CMS receipt command above. Both native Linux lanes run this case alongside
the existing sealed receipt and interoperability controls. The case runs T223 with the
same serial two-director, two-document fixture and its independent pixel observations.
The observations come from fixed stencil vectors and expected placement. Production
qualification still requires an independent renderer to observe the actual pages.

The fixture consumes the complete ordered candidates inside the original revocable
handoff. It rechecks T40 coverage and binds the candidate digests and checked pixels
to a synthetic manifest with the same review commitment, signed receipt history, attempt,
journal checkpoint and document source versions. The private issuer receives only two
ordered 32-byte digests and disposable control input. It produces both T37 seals under
one synthetic leaf, destroys its private material and exits. The approved-digest mapping,
manifest, resource versions and issuance receipts are simulated authorized records.

The fixture embeds the issued T19 tokens using T58, then writes and authenticates
standard per-envelope ciphertext frames under the exact `sealed-pdf` resource and key
version. T40 and T41 check the recovered PDFs and their receipts. The independent T62 and
OpenSSL processes check those exact exports, verify detached CMS over the bytes recovered
from the stored frames and check the binding to the public leaf returned by the issuer.
The controls reject a missing slot, another slot's receipt, another resource's encryption
context and changes to covered PDF bytes. The keyless checks use the fixture leaf as a
deliberately supplied trust anchor. Deployment still requires durable authorization and
receipts, atomic publication, and a trusted certificate path.

The existing launcher, native deadlines and private result limits apply. The fixture runs
the issuer through bounded pipes and passes only its public results to the verifier through
an anonymous descriptor. It publishes no artifacts. The case adds no dependency or
configuration. The PDF writer retains its MIT licence and the
[Spleen notices](signing-marks.md) apply to the fixture marks. Existing
[OpenSSL](signing-runtime.md#update-and-redistribution) and
[Temurin and PDFBox](signing-pdfbox-coverage.md) notices apply.

## Requirements for the later worker

Successful qualification establishes suitability. The proposed [deployment owner activation
contract](signing-activation.md#owner-authorization) establishes the active version for the exact
company. Before the issuer reruns capacity qualification, the control service verifies the
owner decision and current predecessor and obtains an exact deployment-wide reservation for the
authenticated leaf key. The isolated check uses a fixed input, discards CMS output and binds its
result to the [reservation and staged custody versions](signing-activation.md#installation-and-concurrency).

The envelope administrator separately authorizes the exact issuance manifest.
The [static mark checks](signing-marks.md#preview-finalization-and-export) precede
that authorization. The covered-byte digest binds those checked page bytes through
issuance and authenticated export. A later private issuer must resolve the credential from
issuer-only custody and acquire a fenced attempt from locked, company-scoped authority
records. Follow the [activation and issuance fences](signing-activation.md#issuance-and-publication). Recheck live
approval, authority, revocation, expiry, grants and the exact active certificate version at
claim, before each slot and before publication. Resolve the ordered slot, frozen candidate, expected digest,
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
