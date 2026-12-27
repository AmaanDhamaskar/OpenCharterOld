# 0028 PDF preparation, digital seals and verification

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-26 |
| Decided by | Orchestrator after [M4-T03 review](../reviews/tasks/M4-T03.md) |
| Proposed by | M4-T03 executor |
| Task | [M4-T03](../tasks/M4/M4-T03-pdf-toolchain.md) |

## Context

SIG-1 requires several PDFs and five field types. SIG-5 keeps sealed contents in the browser.
SIG-6 requires a digital seal on each completed PDF using a replaceable instance certificate.
SIG-7 links the finished bytes to the signing record and certificate of completion. The person
signing confirms the document and their field values. A separate instance key applies the
machine seal after the recorded approvals and signing steps.

The workspace runs Node 24 and pnpm 12.25.1. The hosted `verify` workflow uses Node 24.23.0
on `ubuntu-24.04`, installs the frozen lockfile, checks declared licences, and installs
Chromium through Playwright 1.65.1 for the isolated Supabase and browser suites. The worker's
package is ESM and uses the Node-only `@opencharter/signing` export. The web app uses Next.js
16.4.6. Keep the browser tooling in an explicit client entry and the certificate adapter in a
private worker entry. The converter currently requires an unprivileged Linux x86-64 or arm64
worker, Bubblewrap, distribution Python and Poppler. The hosted workflow provisions no PDF
converter or pinned PDF coverage and certificate toolchain. The pinned PostgreSQL race image
only serves database checks. The [implementation contract](../signing-pdf.md#verification-matrix)
defines deployment acceptance tests for runtime compatibility and isolation.
[Workspace](../../package.json) · [Worker](../../apps/worker/package.json) · [Signing package](../../packages/signing/package.json) · [Web](../../apps/web/package.json) · [CI](../../.github/workflows/verify.yml) · [Race image](../../.github/ci/prepare_race_image.py) · [Converter](../converter-sandbox.md)

## Decision

Prefer a constrained static PDF export prepared with separate inspection, rendering and
verification boundaries. Generate a detached CMS seal for each PDF in the private Node
worker's certificate adapter. Use the same covered-byte contract for standard and sealed
mode. Standard mode allows worker inspection. Sealed mode permits the certificate adapter
to receive only the eligible PDF digest plus the operation's scoped authorization context.
The separate [implementation contract](../signing-pdf.md) specifies the PDF profile, release
gates and what the resulting evidence can establish. The initial sealed profile requires
explicit access to the full candidate set for the sender and every required signer before
upload. Reject plans with disjoint document grants before sharing the passphrase or any
artifacts. Recheck the grants at release. The issuer commits SHA-256 of the complete
canonical serialized `/Contents` token in each immutable issuance receipt. A verified
download must match that token and the covered bytes against the authenticated receipt for
the selected document slot. The [download contract](../signing-pdf.md#bind-each-download-to-authorized-issuance)
specifies how sealed recipients perform this check in the browser.

| Purpose | Proposed pin and licence | API and deployment fit |
| --- | --- | --- |
| Worker inspection | pikepdf **10.19.0**, MPL-2.0, built against qpdf **12.4.4**, Apache-2.0 | Use `pikepdf.open(..., attempt_recovery=False)` and `check_pdf_syntax()`, followed by explicit object and active-content policy checks. `qpdf --check` independently reports syntax warnings and errors during qualification. Run as a bounded child of Node on Linux, with Python 3.11 or newer. Verify the actual linked qpdf version and wheel notices in the worker artifact. [pikepdf pin](https://github.com/pikepdf/pikepdf/tree/v10.19.0) · [qpdf checks](https://github.com/qpdf/qpdf/blob/v12.4.4/manual/cli.rst) · [Existing call](../../apps/worker/src/documents/conversion.py) |
| PDF preview | `pdfjs-dist` **6.5.438**, Apache-2.0 | Use `getDocument({ data, stopAtErrors: true, enableXfa: false })`, `getPage` and canvas `render` with annotations disabled. Bundle matching native parser and renderer workers from the tagged release. PDF.js can switch to a fake parser or execute page operators in the frame. Build a sealed-only display adapter from the pinned source that requires affirmative readiness from both native workers and removes frame-thread drawing fallback. Verify parser readiness on the exact native port before PDF transfer. Qualify the packaged browser with separate parser startup, renderer startup and graphics initialization failures, including a native parser that never signals ready while the renderer is healthy. The upstream Node build's engine range includes Node 24.23.0. Use the browser build on the pinned Chromium and supported interactive browsers. [Release](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438) · [Worker options](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/worker_options.js#L34-L64) · [Parser initialization and fallback](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L2184-L2264) · [Parser readiness](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/core/worker.js#L1120-L1127) · [Renderer fallback](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L3434-L3493) · [Engines](https://github.com/mozilla/pdf.js/blob/v6.5.438/package.json) |
| Static authoring and field appearance | `@cantoo/pdf-lib` **2.11.0**, MIT | The tagged maintained fork supplies `PDFDocument.create`, `load`, `save`, `PDFPage.drawImage`, `drawText` and `drawRectangle`, plus low-level typed PDF objects for reserving the signature. Use its browser or ESM entry as appropriate. The browser's source policy must inspect the object graph and cross-reference structure. The library's `throwOnInvalidObject` option alone leaves recovery paths. Keep the writer on newly owned data. [Package](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/package.json) · [Authoring APIs](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/api/PDFPage.ts) · [Parser](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/core/parser/PDFParser.ts) |
| Certificate bootstrap, import, detached CMS issuance and CMS verification | OpenSSL **3.5.10** LTS, Apache-2.0 | Use `req -x509` and `pkcs12 -export` for setup. Import a validated bundle with `PKCS12_parse` inside the key boundary. Call libcrypto `CMS_sign_ex`, `CMS_add1_signer` and `CMS_final_digest` with a binary SHA-256 digest on private input. Check the result using a separate, keyless `cms -verify` process and the actual covered bytes. The Ubuntu 24.04 hosted image documents distro OpenSSL 3.0.13. Qualify the pinned helper and verification binary separately. [Release](https://github.com/openssl/openssl/releases/tag/openssl-3.5.10) · [req](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man1/openssl-req.pod.in) · [PKCS#12](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/PKCS12_parse.pod) · [Binary digest API](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/CMS_final.pod#L15-L37) · [Runner image](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md) |
| Independent PDF coverage checks | Apache PDFBox **3.0.7**, Apache-2.0 | In a bounded, keyless JVM, use `PDFParser.parse(false)` over the exported bytes and `PDDocument.getSignatureFields()` and `getSignatureDictionaries()` to resolve the sole reachable signature. Compare `PDSignature.getByteRange()` and `getContents()` with an independent serialized-layout check that proves a single revision and exact current-file coverage. Use the core library with `pdfbox-io`, `fontbox` and Commons Logging. Qualify the exact Eclipse Temurin HotSpot **21.0.13.1+2** GA JRE on Linux x86-64 and arm64 using the pins below. The hosted image lists Java 21. The `verify` workflow has no PDF-specific qualification lane. [Release](https://github.com/apache/pdfbox/blob/3.0.7/RELEASE-NOTES.txt) · [Strict parser](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/src/main/java/org/apache/pdfbox/pdfparser/PDFParser.java#L139-L151) · [Signature APIs](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/src/main/java/org/apache/pdfbox/pdmodel/interactive/digitalsignature/PDSignature.java#L293-L327) · [Dependencies](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/pom.xml#L49-L80) |
| Local browser CMS verification | `pkijs` **4.1.0**, BSD-3-Clause, with Web Crypto | Use `SignedData.verify({ signer: 0, data, checkChain: false })` on the exact concatenated covered ranges with the selected leaf pinned separately. Check CMS structure and the certificate binding before reporting integrity. Chain trust is a separate validation result based on explicit trust policy. Test Next bundling in Chromium and verify that no Node-only dependency or remote fetch enters the client. [Release](https://github.com/PeculiarVentures/PKI.js/releases/tag/v4.1.0) · [Verify API](https://github.com/PeculiarVentures/PKI.js/blob/v4.1.0/src/SignedData.ts) · [Web Crypto](https://www.w3.org/TR/WebCryptoAPI/) |

Reuse Poppler's `pdftoppm` for rasterizing standard input in the existing converter isolation
model. Its repository-tested baseline is distribution Poppler 25.03.0 and its distro build is
maintained by the deployer through security updates. Pin the patched system package and worker
artifact when implementing this proposal. System tools are separate executables and retain
their distribution notices. [Converter prerequisites](../converter-sandbox.md#runtime-prerequisites) · [Poppler](https://poppler.freedesktop.org/)

The worker applies one CMS detached signature per PDF using PDF `/ByteRange` and
`/SubFilter /ETSI.CAdES.detached`, SHA-256, and RSA PKCS#1 v1.5 with a dedicated RSA document
certificate. OpenSSL finalizes the signed content digest and generates the SigningCertificateV2
attribute with `CMS_CADES` and an explicit SHA-256 signer digest. Validate the exact signature
profile before describing the export as PAdES Baseline. Trust requires a configured certificate
policy. A default self-signed certificate can pass cryptographic integrity checks and remain
unknown to an external viewer's trust store. [PDF 2.0, clause 12.8](https://pdfa.org/resource/iso-32000-2/) · [CAdES PDF profiles](https://www.etsi.org/deliver/etsi_en/319100_319199/31914201/) · [CMS](https://www.rfc-editor.org/rfc/rfc5652) · [SigningCertificateV2](https://www.rfc-editor.org/rfc/rfc5035) · [Tagged CAdES implementation](https://github.com/openssl/openssl/blob/openssl-3.5.10/crypto/cms/cms_sd.c#L449-L503)

### Verifier runtime artifacts

Eclipse Adoptium publishes Temurin HotSpot 21.0.13.1+2 as a general-availability release
on its maintained Java 21 LTS line. Use the Linux glibc JRE archives below. The SHA-256
values come from the upstream release's archive metadata.
[GA release](https://github.com/adoptium/temurin21-binaries/releases/tag/jdk-21.0.13.1%2B2) · [Release metadata](https://api.github.com/repos/adoptium/temurin21-binaries/releases/tags/jdk-21.0.13.1%2B2) · [Temurin support table](https://github.com/adoptium/adoptium.net/blob/main/content/asciidoc-pages/support/_partials/support-table.adoc)

| Linux architecture | Pinned JRE archive | Published SHA-256 |
| --- | --- | --- |
| x86-64 | [`OpenJDK21U-jre_x64_linux_hotspot_21.0.13.1_2.tar.gz`](https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jre_x64_linux_hotspot_21.0.13.1_2.tar.gz) | `18f44fab9065217f3ba61d0eef8a7b5f3c3713aa7293001b0d4ac10ede3850f0` · [Checksum file](https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jre_x64_linux_hotspot_21.0.13.1_2.tar.gz.sha256.txt) |
| arm64 | [`OpenJDK21U-jre_aarch64_linux_hotspot_21.0.13.1_2.tar.gz`](https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jre_aarch64_linux_hotspot_21.0.13.1_2.tar.gz) | `52bc58323d9266538a6361a3cf8365fc1186dd9510d7f33f623681c4aabb7e72` · [Checksum file](https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jre_aarch64_linux_hotspot_21.0.13.1_2.tar.gz.sha256.txt) |

Verify the matching archive hash before extracting it into each pinned verifier image.
Run PDFBox and independent CMS verification in an offline, read-only runtime separate from
the private OpenSSL issuer. Give production and test verifiers only the PDF and public
verification inputs, with no issuer key, secret mounts or certificate-operation socket.
Use the same pins when qualifying the verifier with synthetic fixtures on each architecture.

### Writer qualification on 2026-12-27

The [M4-T53 review](../reviews/tasks/M4-T53.md) qualified the published CommonJS entry of
`@cantoo/pdf-lib@2.11.0` on Node 24.23.0 via `createRequire`. The native ESM entry fails to
load because its imports of font metrics omit the JSON import attribute. Use the qualified
entry for Node fixtures. Keep the Node loader outside browser code. The package is currently
a development dependency. Before production use, qualify the deployed worker inside its
offline sandbox, the pinned browser bundle in its isolated frame and the independent PDFBox
check against the exact output.

When redistributing the writer or its assets, preserve the
[licences and bundled notices](../signing-writer.md#dependency-and-notices), including
the Adobe Core 14 metrics notices, accompanying unmodified terms in `MustRead.html`,
required modification notices and Unicode encoding notices. Verify these files in the
actual distribution.

## Alternatives

- `@signpdf/signpdf` **4.1.0** with `@signpdf/signer-p12` **4.1.0** is a maintained MIT
  Node candidate. Its `SignPdf.sign` route signs a prepared PDF buffer through its signer
  interface. The stock P12 adapter takes the covered PDF bytes, and the plain placeholder
  helper assumes specific byte positions. Using it for standard only would require a second
  issuance path for sealed mode and a separate PDF verifier. [Upstream release](https://github.com/vbuch/node-signpdf/releases/tag/v4.1.0) · [Placeholder and signer options](https://github.com/vbuch/node-signpdf/blob/v4.1.0/README.md)
- Upstream `pdf-lib` **1.17.1** is MIT and usable in Node and browsers. Its published release
  dates to 2021. Prefer the tagged Cantoo fork for active maintenance. PDF.js remains the
  renderer. qpdf supports source inspection and PDFBox provides an independent export reader. [Upstream release](https://github.com/Hopding/pdf-lib/releases/tag/v1.17.1)
- The OpenSSL 3.5.10 CMS CLI supports detached prehashed signing with `-sign -digest`
  and CAdES signed attributes with `-cades`. Its digest option takes hex in argv. The private
  helper uses the binary libcrypto interface to keep digests out of command lines and logs.
  Use the CLI for independent verification over the bytes extracted by the PDF verifier.
  [OpenSSL digest option](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man1/openssl-cms.pod.in#L218-L226) · [CAdES option](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man1/openssl-cms.pod.in#L469-L474)
- qpdf syntax checks help with source inspection. The independent export path also needs the
  signature dictionary, its serialized byte range and a CMS verdict. A beta PDF signing
  package is unsuitable for the proposed production path. [qpdf checking](https://github.com/qpdf/qpdf/blob/v12.4.4/manual/cli.rst) · [pyHanko release](https://github.com/MatthiasValvekens/pyHanko/releases/tag/v0.38.2)

## Consequences

This decision proposes exact upstream versions for implementation review. This task changes
documentation only. When adopting the packages, verify current release advisories and published
artifact integrity, review the full transitive manifests and bundled assets for both architectures,
and update the package manifests and `pnpm-lock.yaml` together. The pnpm gate matches declared
licences exactly. In particular, review PDF.js optional native canvas dependencies and its CMap,
font and Wasm asset licences. Review the Cantoo font and image packages and PKI.js ASN.1
dependencies. Exclude optional native canvas from the browser bundle and preserve the PDF.js
notices and source patch used for the sealed build. Lock and hash the Python distributions,
PDFBox JARs and worker runtime artifacts separately from pnpm. Review PDFBox's runtime
dependencies and notices, and the compiled qpdf, wheel and distribution notices. Package the
Temurin JRE as a separate runtime outside the pnpm lockfile and licence gate. Retain its
GPL-2.0 licence texts, Classpath and Assembly exceptions as applicable, and bundled third-party
notices when distributing the verifier image for either architecture. Resolve any licence-gate
finding before adoption.
[PDFBox notices](https://github.com/apache/pdfbox/blob/3.0.7/NOTICE.txt) · [Temurin source licence and Classpath Exception](https://github.com/adoptium/jdk21u/blob/jdk-21.0.13.1%2B2/LICENSE) · [Assembly Exception](https://github.com/adoptium/jdk21u/blob/jdk-21.0.13.1%2B2/ASSEMBLY_EXCEPTION) · [Additional licensing](https://github.com/adoptium/jdk21u/blob/jdk-21.0.13.1%2B2/ADDITIONAL_LICENSE_INFO) · [Lockfile](../../pnpm-lock.yaml) · [Licence gate](../../.github/ci/check_licenses.py) · [Allowlist](../../.github/ci/allowed-licenses.txt) · [Workspace release-age policy](../../pnpm-workspace.yaml)

The static export may lose text selection, bookmarks and source accessibility structure.
Prepare the exact preview before approval and retain the original immutable source under its
existing access controls, or in encrypted browser-only custody for sealed mode. Keep an
accessible confirmation interface alongside the PDF canvas. The narrower initial profile and
additional sealed confirmations are proposed implementation choices. Enable issuance only
after the isolated worker, browser, authority and independent verifier tests pass.
