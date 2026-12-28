# Qualify the certificate against the lifetime PDF reservation

Run capacity qualification on the exact protected bundle before the owner makes an activation
decision. The private native library authenticates and inspects the bundle with T24 and requires
T25 eligibility for every member of its supplied certificate path at the independent evaluation
time. Pass the independently obtained leaf DER fingerprint and the `pdf-seal-v1` profile. A
different protected bundle, certificate set, profile or policy needs fresh qualification.
[Owner activation contract](signing-activation.md#owner-authorization)

## Measure the largest permitted encoding

The capacity check uses the same T37 detached CMS construction and profile checks as issuance.
It passes the SHA-256 of the ASCII string
`OpenCharter document-seal capacity qualification v1` without a line ending to OpenSSL as
specified by T64. The check accepts only bundle material, the evaluation time, the profile and
the leaf pin. Its private signature is over signed attributes bound to that fixed input. It is
discarded inside the native call and cannot serve as a PDF seal or issuance receipt.

For this exact set, the embedded certificates, signer identifier, algorithms and
`SigningCertificateV2` stay fixed. SHA-256 has a fixed 32-byte digest and OpenSSL encodes the
RSA signature as an octet string of the modulus width, regardless of the signed content or time.
OpenSSL emits a 13-character canonical UTCTime from 1950 through 2049 and a 15-character
canonical GeneralizedTime outside that interval. The only variable-width field in this
profile is therefore the signing time. Sorting the signed attributes changes their order with
no effect on total length.
[Pinned OpenSSL time encoding](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/ASN1_TIME_set.pod)

The isolated call first checks the complete signed profile and measures it with
`i2d_CMS_ContentInfo(cms, NULL)`. For sizing, it replaces the private object's signing-time
attribute with a canonical GeneralizedTime specimen and asks OpenSSL for the complete DER
length again. This includes every enclosing tag and length even when a field crosses a DER
length boundary. The modified object is used solely for length measurement and is cleared
without serializing it. The resulting bound also covers credentials whose eligible interval
only uses the shorter encoding. Eligibility still limits use to the intersection of the leaf
and path validity intervals, with reference checks at the actual operation time.

A bound through 32,768 bytes fits the T19 reservation. A failure returns zero and clears the
bound and the OpenSSL error queue. Success returns only the verified upper bound. The call
clears its local digest and releases its inspected bundle. Both capacity and issuance clear
the private CMS signature and message-digest octet strings through the OpenSSL setter before
freeing the CMS, including when finalization fails after populating the fields. The pinned setter
reuses the allocation when shortening the string. Its terminating NUL clears the last byte of
the original value. Issuance encodes directly into the bounded result buffer and clears the
whole result on failure. Keep the call in the private isolated qualification process and clear
the borrowed bundle and password
buffers there after use. Each later issuance still requires T37's independent exact DER and
profile checks and the separately authenticated approval and activation evidence.
[T37 detached CMS](signing-cms.md) · [T19 PDF reservation](signing-reservation.md) · [Pinned OpenSSL ASN.1 setter](https://github.com/openssl/openssl/blob/openssl-3.5.10/crypto/asn1/asn1_lib.c#L286-L337)

## Repeat the native qualification

Run the existing `scripts/signing/test-cms-qualification.py` suite using the qualified OpenSSL
prefix. The hosted signing matrix runs it on native Linux x86-64 and arm64. The fixtures use
disposable credentials and the existing collector and diagnostic protections. Only the fixture
binary links a controlled clock. It compares T37 sizes before and after the 2050 encoding
transition and exercises a case where the extra time bytes widen an enclosing DER length.
It also checks an exact 32,768-byte fit, a 32,769-byte worst case that fits with UTCTime,
the fixed qualification digest, expired path members, unsupported profiles, incorrect leaf pins,
and malformed input. The fixtures check that both original CMS buffers are zero before
release on success and denial, including a forced failure immediately after finalization.
The capacity fixture emits no bytes on success or denial.

There are no new configuration settings or dependencies. The native library and tests use the
repository's AGPL-3.0-or-later licence. The existing checksum-pinned OpenSSL runtime retains its
Apache-2.0 notices.
[Runtime notices](signing-runtime.md#update-and-redistribution)
