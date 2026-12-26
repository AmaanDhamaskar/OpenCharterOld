# 0028 PDF preparation, digital seals and verification

| Field | Value |
| --- | --- |
| Status | proposed |
| Date | 2026-12-26 |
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
converter or certificate toolchain, and the pinned PostgreSQL race image only serves database
checks. Upstream source and repository configuration were checked for this proposal. Runtime
compatibility and isolation have deployment acceptance tests in the [implementation contract](../signing-pdf.md#verification-matrix).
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
artifacts. Recheck the grants at release.

| Purpose | Proposed pin and licence | API and deployment fit |
| --- | --- | --- |
| Worker inspection | pikepdf **10.19.0**, MPL-2.0, built against qpdf **12.4.4**, Apache-2.0 | Use `pikepdf.open(..., attempt_recovery=False)` and `check_pdf_syntax()`, followed by explicit object and active-content policy checks. `qpdf --check` independently reports syntax warnings and errors during qualification. Run as a bounded child of Node on Linux, with Python 3.11 or newer. Verify the actual linked qpdf version and wheel notices in the worker artifact. [pikepdf pin](https://github.com/pikepdf/pikepdf/tree/v10.19.0) · [qpdf checks](https://github.com/qpdf/qpdf/blob/v12.4.4/manual/cli.rst) · [Existing call](../../apps/worker/src/documents/conversion.py) |
| PDF preview | `pdfjs-dist` **6.5.438**, Apache-2.0 | Use `getDocument({ data, stopAtErrors: true, enableXfa: false })`, `getPage` and canvas `render` with annotations disabled. Use a matched, locally bundled worker, canvas only and no scripting viewer. PDF.js automatically falls back to a same-thread fake worker on startup failure. Require a ready native worker before passing PDF bytes to PDF.js. The upstream Node build's engine range includes Node 24.23.0. Use the browser build in the isolated frame and qualify it on Playwright Chromium and supported interactive browsers. Block processing on worker startup failure in the [packaged browser test](../signing-pdf.md#verification-matrix). [Release](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438) · [Display API](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js) · [Worker fallback](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L2194-L2264) · [Engines](https://github.com/mozilla/pdf.js/blob/v6.5.438/package.json) |
| Static authoring and field appearance | `@cantoo/pdf-lib` **2.11.0**, MIT | The tagged maintained fork supplies `PDFDocument.create`, `load`, `save`, `PDFPage.drawImage`, `drawText` and `drawRectangle`, plus low-level typed PDF objects for reserving the signature. Use its browser or ESM entry as appropriate. The browser's source policy must inspect the object graph and cross-reference structure. The library's `throwOnInvalidObject` option alone leaves recovery paths. Keep the writer on newly owned data. [Package](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/package.json) · [Authoring APIs](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/api/PDFPage.ts) · [Parser](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/core/parser/PDFParser.ts) |
| Certificate bootstrap, import and independent CMS verification | OpenSSL **3.5.10** LTS, Apache-2.0 | Use `req -x509` to generate the deployment's disposable or setup certificate and `pkcs12 -export` for a PKCS#12 bundle. Inspect imported bundles in the key boundary, validate the selected leaf and chain, and use offline `cms -verify` for independent tests. The current Ubuntu 24.04 runner image documents distro OpenSSL 3.0.13. Qualify the pinned build separately from the generic host image. [Release](https://github.com/openssl/openssl/releases/tag/openssl-3.5.10) · [req](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man1/openssl-req.pod.in) · [pkcs12](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man1/openssl-pkcs12.pod.in) · [cms](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man1/openssl-cms.pod.in) · [Runner image](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md) |
| Detached CMS issuance and PDF coverage checks | pyHanko **0.38.2**, MIT with included BSD-3-Clause notices | Use `SimpleSigner.load_pkcs12_data` and `Signer.async_sign(digest, "sha256", use_pades=True)` for seal issuance. The digest API avoids an artificial PDF or exposure of document bytes to the key-holding process. In a different process with no key access, use `PdfFileReader(strict=True)` with decode limits, `embedded_signatures` and `EmbeddedPdfSignature.compute_integrity_info()` for coverage. It needs Python 3.11 or newer. [Version](https://github.com/MatthiasValvekens/pyHanko/blob/v0.38.2/docs/changelog.rst) · [Manifest](https://github.com/MatthiasValvekens/pyHanko/blob/v0.38.2/pkgs/pyhanko/pyproject.toml) · [Signer API](https://github.com/MatthiasValvekens/pyHanko/blob/v0.38.2/pkgs/pyhanko/src/pyhanko/sign/signers/pdf_cms.py) · [Coverage](https://github.com/MatthiasValvekens/pyHanko/blob/v0.38.2/pkgs/pyhanko/src/pyhanko/sign/validation/pdf_embedded.py) |
| Local browser CMS verification | `pkijs` **4.1.0**, BSD-3-Clause, with Web Crypto | Use `SignedData.verify({ signer: 0, data, checkChain: false })` on the exact concatenated covered ranges with the selected leaf pinned separately. Check CMS structure and the certificate binding before reporting integrity. Chain trust is a separate validation result based on explicit trust policy. Test Next bundling in Chromium and verify that no Node-only dependency or remote fetch enters the client. [Release](https://github.com/PeculiarVentures/PKI.js/releases/tag/v4.1.0) · [Verify API](https://github.com/PeculiarVentures/PKI.js/blob/v4.1.0/src/SignedData.ts) · [Web Crypto](https://www.w3.org/TR/WebCryptoAPI/) |

Reuse Poppler's `pdftoppm` for rasterizing standard input in the existing converter isolation
model. Its repository-tested baseline is distribution Poppler 25.03.0 and its distro build is
maintained by the deployer through security updates. Pin the patched system package and worker
artifact when implementing this proposal. System tools are separate executables and retain
their distribution notices. [Converter prerequisites](../converter-sandbox.md#runtime-prerequisites) · [Poppler](https://poppler.freedesktop.org/)

The worker applies one CMS detached signature per PDF using PDF `/ByteRange` and
`/SubFilter /ETSI.CAdES.detached`, SHA-256, and RSA PKCS#1 v1.5 with a dedicated RSA document
certificate. pyHanko constructs the CMS signed attributes, including the content digest and
certificate binding. Validate the exact signature profile before describing the export as
PAdES Baseline. Trust requires a configured certificate policy. A default self-signed
certificate can pass cryptographic integrity checks and remain unknown to an external viewer's
trust store. [PDF 2.0, clause 12.8](https://pdfa.org/resource/iso-32000-2/) · [CAdES PDF profiles](https://www.etsi.org/deliver/etsi_en/319100_319199/31914201/) · [CMS](https://www.rfc-editor.org/rfc/rfc5652) · [SigningCertificateV2](https://www.rfc-editor.org/rfc/rfc5035)

## Alternatives

- `@signpdf/signpdf` **4.1.0** with `@signpdf/signer-p12` **4.1.0** is a maintained MIT
  Node candidate. Its `SignPdf.sign` route signs a prepared PDF buffer through its signer
  interface. The stock P12 adapter takes the covered PDF bytes, and the plain placeholder
  helper assumes specific byte positions. Using it for standard only would require a second
  issuance path for sealed mode and a separate PDF verifier. [Upstream release](https://github.com/vbuch/node-signpdf/releases/tag/v4.1.0) · [Placeholder and signer options](https://github.com/vbuch/node-signpdf/blob/v4.1.0/README.md)
- Upstream `pdf-lib` **1.17.1** is MIT and usable in Node and browsers. Its published release
  dates to 2021. Prefer the tagged Cantoo fork for active maintenance. PDF.js remains the
  renderer and qpdf or pyHanko provides worker structure checks. [Upstream release](https://github.com/Hopding/pdf-lib/releases/tag/v1.17.1)
- qpdf inspection and a raw OpenSSL CMS command are usable with Linux runtimes and permitted
  licences. Keep OpenSSL as an independent verifier and setup utility. A raw CMS operation
  would require a separate supported prehashed issuance API and explicit profile attributes.
  qpdf syntax checks alone give no PDF signature result. [OpenSSL CMS](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man1/openssl-cms.pod.in) · [qpdf checking](https://github.com/qpdf/qpdf/blob/v12.4.4/manual/cli.rst)

## Consequences

This decision proposes exact upstream versions for implementation review. This task changes
documentation only. When adopting the packages, verify current release advisories and published
artifact integrity, review the full transitive manifests and bundled assets for both architectures,
and update the package manifests and `pnpm-lock.yaml` together. The pnpm gate matches declared
licences exactly. In particular, review PDF.js optional native canvas dependencies and its CMap,
font and Wasm asset licences. Review the Cantoo font and image packages and PKI.js ASN.1
dependencies. Do not bring optional native canvas into the browser bundle. Lock and hash the
Python distributions or the worker image separately, and review compiled qpdf, wheel and
distribution notices outside pnpm. Resolve a licence gate explicitly before adoption. The
existing minimum release age exceptions are unrelated. [Lockfile](../../pnpm-lock.yaml) · [Licence gate](../../.github/ci/check_licenses.py) · [Allowlist](../../.github/ci/allowed-licenses.txt) · [Workspace release-age policy](../../pnpm-workspace.yaml)

The static export may lose text selection, bookmarks and source accessibility structure.
Prepare the exact preview before approval and retain the original immutable source under its
existing access controls, or in encrypted browser-only custody for sealed mode. Keep an
accessible confirmation interface alongside the PDF canvas. The narrower initial profile and
additional sealed confirmations are proposed implementation choices. Enable issuance only
after the isolated worker, browser, authority and independent verifier tests pass.
