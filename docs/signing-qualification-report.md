# Qualify the exact document-seal candidate

The private native builder produces one protected report after the supplied bundle passes
[T24 inspection](signing-certificates.md), T25 pin and path policy, and
[T107 capacity qualification](signing-capacity.md). The offline owner and issuer can use the
report to compare the same candidate under the [activation contract](signing-activation.md).

## Inputs and results

Run the builder in the isolated qualification process on the checksum-pinned, statically
linked OpenSSL 3.5.10 profile. Use one complete protected PKCS#12 bundle of at most 65,536 bytes,
a private 64-byte lowercase hexadecimal passphrase and an independently obtained 32-byte
leaf DER pin. Supply the qualified evaluation time in whole Unix seconds and the
`pdf-seal-v1` profile. The builder snapshots the inputs, inspects the bundle once, and
passes the same inspected key and certificates to policy, capacity and report encoding.
Require strict DER throughout each authenticated certificate, including the nested issuer
and subject names, extension values and RSA public key. Certificate re-encoding must
preserve the exact bag bytes. The report uses the verified leaf-to-root path. The order
of the PKCS#12 bags can vary.

Success supplies the exact report bytes and their SHA-256. Failure returns zero, clears
the entire result and discards OpenSSL diagnostics. The builder clears its passphrase copy
and protected bundle snapshot and releases the inspected private key on both paths. The
caller clears the borrowed input after use. Capacity qualification uses the fixed T64 input
and clears the internal CMS signature and digest. The report carries public certificate
facts and policy evidence for protected use.

## Version 1 encoding

Use the following fields in order. A byte is eight bits. Integer fields use big-endian
order. Signed fields use two's complement. Hash fields are the 32 binary bytes of platform
SHA-256. Convert hashes to exactly 64 lowercase hex characters when projecting them into T103
and the protected control evidence. Include no padding or trailing bytes. Read only the
returned byte count. The in-memory result length, unused buffer space and returned report
digest sit outside the frame.

1. The ASCII string `opencharter:document-seal:qualification-report:v1` and one NUL.
2. Qualification evaluation time as an unsigned eight-byte Unix millisecond value. It lies
   from 0 through 253402300799000 inclusive and is a multiple of 1,000.
3. One profile byte with value 1 for `pdf-seal-v1`.
4. One capacity outcome byte with value 1 for qualified.
5. The lifetime CMS DER upper bound as an unsigned four-byte value from 1 through 32,768.
6. The SHA-256 of the exact protected PKCS#12 bytes.
7. The SHA-256 of the exact leaf certificate DER. This equals the independent pin.
8. The SHA-256 of the canonical leaf SubjectPublicKeyInfo DER.
9. The runtime identity and then the qualification policy identity, each as a binary SHA-256.
10. The SHA-256 of the following exact T103 certificate set frame.
11. The [T103 certificate set frame](signing-owner-record.md#certificate-set-commitment).
    It contains the ASCII set domain and NUL, a one-byte certificate count from 1 through 8,
    and one four-byte unsigned length followed by that many DER bytes for each certificate.
    Require distinct, nonempty certificates with at most 65,536 DER bytes in aggregate.
    The first entry is the exact leaf. The last entry is the self-signed root for a chain.
    A self-signed leaf is the only entry in its set.
12. One validity pair for each certificate in that same order. Each pair contains a signed
    eight-byte inclusive start and a signed eight-byte exclusive end, in Unix seconds.
    Starts can precede 1970. Require every interval to contain the evaluation time and
    every time to lie from -62167219200 through 253402300799 inclusive.

Bound the entire report to 66,048 bytes. Reject unknown domains and versions, invalid values,
missing or trailing bytes, and exact-length or digest mismatches. The report commitment
`qualificationReportSha256` is SHA-256 over all and only these bytes from the domain through
the final validity bound. The certificate set commitment hashes its nested frame, including
its own domain and NUL. The bundle commitment hashes the original, still-protected bytes,
including their authenticated protection encoding. Reordering bags or reprotecting an
otherwise identical set changes the bundle and report commitments.

### Public-key identity

Extract the RSA modulus and exponent from the T25-qualified public leaf. Rebuild an RSA
public key from just these two public integers using OpenSSL's provider APIs. Encode
SubjectPublicKeyInfo with the `rsaEncryption` OID `1.2.840.113549.1.1.1` and DER NULL
parameters. The subjectPublicKey BIT STRING has zero unused bits and contains the DER
`RSAPublicKey` sequence of the positive modulus followed by the public exponent (65537).
Use minimal unsigned magnitudes with a single leading zero byte for a positive DER INTEGER
whose first magnitude byte has its high bit set. Use definite minimal DER lengths throughout.
Hash the complete encoding with SHA-256. Certificates reissued with the same RSA public
parameters have the same key identity even when their leaf pins and certificate set
commitments differ.

### Runtime and policy identities

For each identity, hash the exact ASCII line below without a NUL or line ending.

```text
opencharter:document-seal:runtime:openssl-3.5.10:809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03:native-static-default-v1
opencharter:document-seal:qualification-policy:pkcs12-t24-v1:x509-t25-v1:cms-t37-v1:lifetime-capacity-t107-v1
```

The runtime identity binds the pinned upstream release archive and qualified native static
default-provider profile shared by x86-64 and arm64. Provision and verify the allowed build
and host separately under the runtime qualification procedure. The policy identity binds
the named inspection, certificate, detached CMS and lifetime-capacity policies. A changed
profile requires a fresh qualification and the exact corresponding policy pins.
[Runtime qualification](signing-runtime.md)

## Private TypeScript interfaces

Call `readSealQualificationReport(bytes, expectedReportSha256, expectedRuntimeSha256,
expectedPolicySha256)` in the private control process. Provide the exact byte count as a
non-shared `Uint8Array` view. For the original report, supply the independently retained
digest from authenticated owner custody. For requalification, supply the digest from the
authenticated issuer response for the exact attempt. Provision the runtime and policy pins
through independent deployment policy. All three pins use 64 lowercase hexadecimal
characters. The reader checks the pins against the exact snapshot and the known version 1
profile before returning any fields.

The reader recomputes the exact T103 frame commitment, leaf DER pin and RSA SPKI identity,
and uses Node 24 X.509 to check the exact certificate bytes, ordered issuer signatures and
validity intervals. It checks self-issued names and requires a unique canonical subject
name match among the supplied CAs for each issuer. The reader follows the OpenSSL 3.5.10
T25 name comparison by retaining distinguished name attribute OIDs and relative name
grouping, matching attributes within each group independent of order, and folding ASCII
case and whitespace in the supported string types. Authority key identifiers still inform
the platform issuer check for the selected link. The reader returns `null` on failure.
On success, the immutable `ownerCandidate` contains the six T103 candidate fields and keeps
`candidateExpiresAtMs` as a decimal string. The result also carries `qualifiedAtMs`
as a bigint, `keyIdentitySha256`, `runtimeSha256`, `policySha256`, the integer
`cmsDerUpperBound` and ordered bigint-second `windows` for T106. These fields stay
inside the authenticated control process.

Call `compareSealQualificationReports(retained, fresh)` with two checked results from the
same process. Copies and unvalidated objects fail. A match returns the original immutable
`retained` result and the separate `freshQualifiedAtMs` and
`freshQualificationReportSha256` observations. Both times and both report commitments
remain available. T103 and the approved T106 evidence use the original report commitment
and qualification time. The caller must match the fresh time and digest to the authenticated
issuer response and its exact reservation and attempt. Separately compare the exact staged
bundle hash from immutable custody and retain the full clock evidence for T106. Matching
candidate facts alone establishes neither source authenticity nor freshness, revocation
status, policy qualification, owner approval or authority.

## Compare retained and staged evidence

1. Transfer the original report bytes and digest over an authenticated handoff into
   independent owner-controlled custody before staging. Recompute its report, certificate
   set, leaf and canonical SPKI digests from the exact bytes. Match the runtime and policy
   identities to independent pins. From the leaf validity end, multiply the exact whole
   second by 1,000 for T103 `candidateExpiresAtMs`. Match the leaf pin, expiry, bundle
   hash, set hash, seal profile and original report hash to the confirmed T103 fields.
2. Before opening the staged secret, compare the SHA-256 of the opaque immutable staged
   bundle and the authenticated public projection from independent custody with the
   original evidence. Match the exact leaf, path, validity intervals and key identity to
   the reserved candidate. Check the live transition, scope, predecessor, owner decision,
   clock, reservation and immutable bundle and secret versions at the private issuer
   boundary.
3. In the isolated issuer, authenticate and import the same bounded staged snapshot using
   the matched secret version. Match the actual imported leaf DER and exact certificate set
   to the owner commitments and reserved candidate. Derive the imported key's canonical
   identity from its public parameters alone and match it to the reserved key and the
   qualified leaf. Require all matches before private-key consistency checks or the fixed
   T64 CMS qualification signature. Discard the snapshot and deny on any mismatch.
4. Requalify that imported snapshot under the current qualified issuer time. Match the
   fresh result's candidate facts, including the path, runtime, policy, profile and capacity,
   to the authenticated original report. Bind the fresh result to the original report hash,
   exact attempt, live reservation and immutable custody versions. In the
   [T106 inputs](signing-certificate-changes.md#inputs-and-sequencing), use the original
   report's evaluation milliseconds for `candidate.approved.qualifiedAtMs` and retain its
   hash in the material's `qualificationReportSha256`. Supply the fresh, independently
   observed service and issuer clock evidence at requalification in
   `stagedRequalification.clocks`. Supply the new locked-acceptance readings in
   `clock.evidence`. Recheck continuity, the full clock uncertainty intervals, age,
   every certificate interval, applicable revocation evidence and live eligibility.
   Require fresh owner confirmation if the material, bound policies or retained report changes.

Restrict the report and its digest to authenticated qualification, owner and issuer custody.
Use only the exact candidate fields required for offline owner confirmation. Keep full raw
certificates, bundle bytes, passwords, key material and secret locators out of logs, telemetry,
ordinary workspace displays and release artifacts. Store the bundle and its passphrase in
separate custody paths. Certificate suitability is an input to later owner activation,
revocation checks and independently authorized document issuance.
[Canonical owner record](signing-owner-record.md) · [Private clock bounds](signing-clocks.md)

## Qualification and licences

The existing native signing jobs run the T103 framing vector and synthetic report fixtures
on x86-64 and arm64 under the T46 collector and diagnostics controls. The tests compare exact
report bytes and digests from an independent encoder, plus same-key reissuance, bag order,
reprotection, altered chain, invalid pin, expiry, wrong passphrase, overflow and partial
failures. Synthetic certificates with nonminimal issuer and subject name encodings and
noncanonical key usage must return an empty result, clear private buffers and clear diagnostics.

The TypeScript tests encode reports independently and exercise synthetic RSA certificate
paths through Node's X.509 implementation, including equivalent self-issued names and
competing canonical issuer names with different key identifiers.

The CMS receipt jobs also build the T108 fixtures against the same pinned installation
used for detached CMS. Run the same checks on a native x86-64 or arm64 Linux host with a
T46-compatible core-dump configuration, Node 24.23.0, pnpm and native Java 21. Use the
runtime build prerequisites in the [OpenSSL qualification procedure](signing-runtime.md).

```bash
pnpm --filter @opencharter/signing install --frozen-lockfile
umask 077
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
bash scripts/signing/build-openssl.sh "$work/openssl"
python3 -I scripts/signing/test-cms-receipt.py "$work/openssl" \
  --javac "$(command -v javac)" --work-parent "$work"
```

After the native process exits, the harness checks the report and returned digest against
an independent encoding and sends the exact native bytes, digest and independent public
observations to the private TypeScript reader over a bounded anonymous pipe. The checks
cover self-signed leaves, including different renderings of equivalent common names, and
an ordered leaf, issuer and root with distinct validity windows. The reader must preserve
both times and digests for the retained and later reports of the same bundle, refuse
reprotected and reissued bundles, and reject missing, crossed or altered evidence and
wrong pins. Fixture results use fixed diagnostics. The private bundle, passphrase and key
stay outside the reader. Certificates, report bytes and digests stay in private channels.

The test uses synthetic certificates and fixed evaluation times. Issuer custody,
authenticated live clock evidence, owner activation and human authorization require the
separate controls in the [activation contract](signing-activation.md).

The native library, private reader and test harness use AGPL-3.0-or-later. The check
adds no configuration or dependencies. The existing OpenSSL Apache-2.0 notices apply.
[Runtime notices](signing-runtime.md#update-and-redistribution) ·
[Accepted decision 0071](decisions/0071-signing-qualification-report.md)
