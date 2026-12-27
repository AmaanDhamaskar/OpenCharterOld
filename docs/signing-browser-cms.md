# Browser CMS verification inputs

[ADR 0062](decisions/0062-signing-browser-cms-inputs.md) qualifies development inputs for
the authenticated export in [ADR 0028](decisions/0028-signing-pdf-tools.md). The browser
verifier remains disabled until the packaged Chromium checks pass. This task adds no
runtime configuration, application imports or public package exports.

## Release and provenance

The public npm registry returned 404 for the ADR's `pkijs@4.1.0` on 2026-12-27.
Peculiar Ventures published the GitHub tag, but npm reported `4.0.1` as the latest
stable version. The registry archive for `4.0.1` identifies the exact upstream release
commit `c6ed8d11a34d0e6ff9fb0b3092be530b5e1100f4`. This stable release supports the required
detached verification API and includes DER ordering for signed attributes. The OpenCharter
profile uses the explicit integrity-only path. Review the newer release and its chain
validation changes before enabling any separate trust implementation.
[ADR release](https://github.com/PeculiarVentures/PKI.js/releases/tag/v4.1.0) · [Selected release](https://github.com/PeculiarVentures/PKI.js/releases/tag/v4.0.1) · [Registry version](https://registry.npmjs.org/pkijs/4.0.1)

`pkijs` declares `asn1js@^4.0.0` as its peer. Pin `asn1js@4.1.0` directly because the
qualification uses its DER entry point. The two direct inputs use the same ASN.1 instance.
The complete resolved closure follows. The lockfile, registry manifest and recomputed
archive SHA-512 SRI agreed for each entry. The npm advisory bulk endpoint returned no
advisories for these exact versions on 2026-12-27. Repeat the advisory and licence review
before any distribution or pin change.
[ASN.1 release](https://github.com/PeculiarVentures/ASN1.js/releases/tag/v4.1.0) · [npm advisory endpoint](https://docs.npmjs.com/cli/v11/commands/npm-audit#bulk-advisory-endpoint) · [Frozen lockfile](../pnpm-lock.yaml)

| Package | Licence | Published UTC | Source |
| --- | --- | --- | --- |
| `pkijs@4.0.1` | BSD-3-Clause | 2026-10-27 | [PKI.js v4.0.1](https://github.com/PeculiarVentures/PKI.js/tree/v4.0.1) |
| `asn1js@4.1.0` | BSD-3-Clause | 2026-11-19 | [ASN1.js v4.1.0](https://github.com/PeculiarVentures/ASN1.js/tree/v4.1.0) |
| `@noble/hashes@2.5.1` | MIT | 2026-12-18 | [noble-hashes 2.5.1](https://github.com/paulmillr/noble-hashes/tree/2.5.1) |
| `@peculiar/utils@4.2.0` | MIT | 2026-12-25 | [pvtsutils source commit](https://github.com/PeculiarVentures/pvtsutils/tree/08d916b6fc771677a404be342681ea4b7b51cff6) |
| `bytestreamjs@3.0.0` | BSD-3-Clause | 2026-10-16 | [ByteStream.js v3.0.0](https://github.com/PeculiarVentures/ByteStream.js/tree/v3.0.0) |

PKI.js depends on Noble Hashes, Peculiar Utils and ByteStream.js. ASN1.js also uses
Peculiar Utils. The five archives have no optional dependencies, native bindings,
`binding.gyp`, or preinstall, install and postinstall hooks. The Peculiar packages'
`prepack` scripts build the published modules, and the remaining scripts are for upstream
development. Node 24.23.0 satisfies Noble Hashes' `>=20.19.0` and the other four packages'
`^20.19.0 || >=22.12.0` engine requirements. The youngest release was published on
2026-12-25 at 17:09 UTC. All five met pnpm 12.25.1's 1,440-minute minimum age with
the existing workspace configuration. The temporary resolver disabled lifecycle scripts
and used the public npm registry.
[Release-age policy](https://pnpm.io/settings#minimumreleaseage) · [Workspace configuration](../pnpm-workspace.yaml)

The PKI.js archive SRI is
`sha512-hs6jHBg+Y9ZZ9r5w2CHnKXkGPOr3qWfkLfnZGlbNkP2hceGZ6EgjnTS7tqwbugHXx5mCqoSf4TUH2nu1diirnA==`.
The ASN1.js archive SRI is
`sha512-kcL7adqQpfp+n+18Hh43X5bmN97JSULs26OpJSycfQA6pWXxxPUgMZc+SqfmB3im32zno+u2qxCd7fTJxVai+A==`.
The lockfile also records the SRI of each transitive archive.

Each archive includes a root `LICENSE`. For BSD-3-Clause packages retain the copyright,
conditions and disclaimer in source copies and reproduce them in materials accompanying
binary distributions. The no-endorsement clause applies. The PKI.js and ASN1.js notices
identify GlobalSign and Peculiar Ventures, and the ByteStream.js notice identifies
Peculiar Ventures. Include the MIT copyright and permission notices for Noble Hashes
and Peculiar Utils with all copies or substantial portions. Both licences are compatible
with AGPL-3.0-or-later. Preserve the exact sources and any build or packaging changes
needed to provide the application's corresponding source. Include all five notices in
the packaged distribution.
[Workspace licence gate](../.github/ci/allowed-licenses.txt) · [Application licensing decision](decisions/0001-licences.md)

## Browser entry points

Use named imports from the package roots. The shipped PKI.js ESM entry is
`build/index.js`. Its static imports are `asn1js`, `bytestreamjs`, `@peculiar/utils`,
`@noble/hashes/sha2.js` and `@noble/hashes/legacy.js`. Use ASN1.js's `fromDER` and
construct `ContentInfo` and `SignedData` from that parsed tree. Supply
`new CryptoEngine({ name: "webcrypto", crypto: globalThis.crypto })` explicitly to
`SignedData.verify` so the verifier depends on the isolated context's Web Crypto.
Require a secure context with working `SubtleCrypto`. Resolve and package these modules
locally in the isolated browser target. Reject builds that include Node-only modules,
polyfills or remote resolution, and verify the deployed module graph and network behavior
in Chromium.
[Tagged ESM build](https://github.com/PeculiarVentures/PKI.js/blob/v4.0.1/tsdown.config.ts) · [ASN.1 DER entry](https://github.com/PeculiarVentures/ASN1.js/blob/v4.1.0/src/fromDER.ts) · [PKI.js verify API](https://github.com/PeculiarVentures/PKI.js/blob/v4.0.1/src/SignedData.ts) · [Web Crypto](https://www.w3.org/TR/WebCryptoAPI/)

## Preconditions for detached signature verification

1. Use the authenticated selection and a single bounded, stable snapshot of the selected
   final PDF. Enforce the existing per-artifact limits (sealed 16 MiB, standard 24 MiB) and
   the 32 MiB set limit. Validate the sole current-file signature and its exact
   `/ByteRange`. Isolate one complete DER object of 1 to 32,768 bytes in the fixed
   65,538-byte token and require uppercase hex and exact zero padding. Preserve the raw
   token and both covered byte ranges. [PDF contract](signing-pdf.md) · [Reservation](signing-reservation.md)
2. Decode with a byte ceiling and explicit depth and node budgets. Require a single
   fully consumed DER object and schema-aware checks for DER ordering and canonical
   primitive values, including implicit sets and any nested values decoded separately.
   Reject indefinite lengths, trailing input, overflow, unsupported choices and
   duplicates. The synthetic test uses depth 24 and 512 nodes. Qualify production
   budgets against full approved certificate chains before activation. PKI.js's general
   `fromBER` and `SignedData.verify` cover broader formats than the seal profile.
3. Require `ContentInfo` for CMS SignedData, one SHA-256 digest algorithm, detached
   `id-data`, one version-1 signer identified by issuer and serial, the allowed X.509
   certificates only (one leaf and its exact qualified chain within eight total),
   and no CRLs or other revocation choices. Require the T37 SHA-256
   identifier with absent or ASN.1 NULL parameters and RSA PKCS#1 v1.5 via `rsaEncryption` with
   NULL parameters. Enforce the qualified leaf's RSA algorithm, key size, exponent
   and usage, and the signature length for that key. Reject unsupported algorithms,
   alternate subject-key lookup, appended certificate choices and ambiguous leaf selection.
   [T37 CMS profile](signing-cms.md) · [Certificate eligibility](signing-certificates.md#check-seal-eligibility)
4. Require exactly one value each for `contentType` (`id-data`), `messageDigest` (the
   32-byte SHA-256 of the exact concatenated covered ranges), valid `signingTime`,
   and `SigningCertificateV2`. Require no unsigned or other signed attributes. In
   `SigningCertificateV2`, require the T37 shape with one ESSCertIDv2, default SHA-256,
   the hash of the exact selected leaf DER, and matching issuer and serial. T37
   compares the exact OpenSSL-generated attribute. Check the preserved signed-attribute
   encoding and its DER SET OF form. CMS signing time records the issuer's clock.
   Verify the application approval and event times from their authenticated records.
   [T37 attribute checks](../packages/signing/native/cms-qualification.c) · [RFC 5035](https://www.rfc-editor.org/rfc/rfc5035)
5. Compare the SHA-256 of the exact embedded leaf DER with the authenticated
   historical fingerprint for that issuance. Resolve the pin independently of the
   CMS and any currently active certificate. Select the same unique leaf that PKI.js
   will use. Run `verify({ signer: 0, data, checkChain: false }, engine)` on the exact
   concatenated ranges, copied into one exact-sized `ArrayBuffer` as `data`. Require a
   literal true.
   Convert false, decoding errors and rejections to the fixed verification failure.
   PKI.js checks the digest and signature, while profile, leaf, authorization and
   issuance checks depend on the other inputs. [PKI.js verifier](https://github.com/PeculiarVentures/PKI.js/blob/v4.0.1/src/SignedData.ts)

Compare the independently measured covered-byte and canonical token SHA-256 with the
authenticated issuance receipt, and the whole-file SHA-256 with the authenticated
completion record. Apply the release selection and artifact binding checks, including
the selected company, envelope, reviewed revision, finalization, ordered slot, historical
leaf, profile, manifest and released artifact version. For sealed exports also match
the authenticated ciphertext version, receipt ID and decrypted context. Maintain
separate outcomes for signature integrity, receipt binding, whole-file integrity and
offline trust. Obtain trust anchors and revocation evidence solely through a separately
authorized offline policy. Embedded certificates are candidates for verification.
For missing or inconclusive trust evidence, report trust as undetermined. The verifier
needs no AIA, OCSP, CRL, system trust store or other network lookup.
[Issuance evidence](signing-issuance-evidence.md) · [Certificate policy](signing-certificates.md#check-seal-eligibility)

## Qualification and remaining release tests

The development test loads both exact module versions, confirms the resolved peer identity,
and parses a bounded synthetic detached SignedData containing the four attribute types.
A fabricated public certificate and invalid signature reach the platform verification
operation. Changing the synthetic content fails at the digest check. Truncation, trailing
octets, BER indefinite lengths, resource-budget exhaustion and oversize input fail the
strict parser path. The test creates no private keys and reports fixed outcomes without
printing input or upstream error objects. Run
`pnpm exec vitest run packages/signing/src/pdf/browser-cms-inputs.test.ts` in the frozen workspace.

Run the packaged Chromium build with network denied. Verify that the module graph uses
only the pinned local inputs and that the isolated context has Web Crypto. Test unavailable
crypto, malformed or oversized DER, unsupported algorithms, duplicated or missing
attributes and ambiguous or wrong historical certificates. Port the T81 real synthetic
cases to the packaged browser and compare integrity with the independent keyless OpenSSL
and PDFBox results. Accept each exact export with its own receipt, including historical
retrieval after rotation. Deny the same-leaf and same-coverage substitute with an updated
whole-file hash but an old receipt, and deny modified coverage, padding, token spelling
and appended revisions. Exercise locally supplied trust outcomes independently of these
integrity results. Require bounded execution and fixed failure messages throughout.
[T81 qualification](signing-cms.md) · [Browser isolation and verification matrix](signing-pdf.md#verification-matrix)
