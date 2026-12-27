# Sealed PDF.js build inputs

[ADR 0061](decisions/0061-signing-pdfjs-inputs.md) qualifies development inputs for the browser
path in [ADR 0028](decisions/0028-signing-pdf-tools.md). The sealed browser build stays disabled
until the patched distribution passes the [signing PDF contract](signing-pdf.md#isolation-and-bounds).
The qualification checks only read and hash public package files.

## Release and dependency inventory

Mozilla's latest non-prerelease at qualification was `v6.5.438`, published on 2026-11-01.
The npm release was published on 2026-11-01 at 18:22:21 UTC. Its `gitHead` is
`0a4153349dc473ba950fc17941c5ca7eda43c1de`, the commit reached by the Mozilla release tag.
The display adapter and both worker bundles carry version `6.5.438` and build `0a4153349`.
[Release](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438) · [Tagged build recipe](https://github.com/mozilla/pdf.js/blob/v6.5.438/gulpfile.mjs#L3521-L3670) · [Registry archive](https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz)

- The published package declares engines `>=22.13.0 || >=24`, an empty `scripts` object, and
  no required or peer dependencies. The tagged source toolchain separately declares
  `>=22.22.3 || >=24.15.0 || >=26.0`. Node 24.23.0 fits both ranges.
  [Upstream source manifest](https://github.com/mozilla/pdf.js/blob/v6.5.438/package.json)
- The lockfile and public registry agree on the archive SHA-512 SRI
  `sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==`. The blob verified against that SRI, and the archive's
  name, version and licence matched the registry metadata. The same checks
  covered every optional package in the lockfile closure.
  [Signing lockfile](../pnpm-lock.yaml)
- The optional range `@napi-rs/canvas ^1.0.13` resolved to `1.2.1`. Its 11 optional
  packages also resolve to `1.2.1`, with no further npm dependencies. The wrapper
  has build, test and publish scripts. Neither it nor the platform packages have
  install lifecycle hooks. All declare Node `>= 10` and MIT. The platforms each
  carry a native `skia.*.node` binary and an SBOM. The Windows arm64 package also
  contains `icudtl.dat`. The wrapper ships MIT and Chromium BSD-style notices in
  `LICENSE`. The platform SBOMs list native components with separate terms,
  including MPL-2.0, FreeType's FTL, ICU, Unicode-3.0, libpng, zlib and
  libjpeg-turbo's BSD-3-Clause/IJG/zlib notices. Some entries carry no licence
  label. The platform packages omit standalone licence texts. Exclude the
  wrapper, platform binaries, data and their loaders from any browser distribution.
  [Canvas source release](https://github.com/Brooooooklyn/canvas/tree/v1.2.1) · [Canvas notices](https://github.com/Brooooooklyn/canvas/blob/v1.2.1/LICENSE)
- The platform suffixes under `@napi-rs/canvas-` are `android-arm64`, `darwin-arm64`,
  `darwin-x64`, `linux-arm-gnueabihf`, `linux-arm64-gnu`, `linux-arm64-musl`,
  `linux-riscv64-gnu`, `linux-x64-gnu`, `linux-x64-musl`, `win32-arm64-msvc` and
  `win32-x64-msvc`. OS, CPU, libc and each exact integrity are in the lockfile.
- Every resolved version cleared pnpm 12.25.1's default 1,440-minute minimum age at
  qualification. The final optional publication was 2026-11-25 at 08:06:47 UTC.
  The workspace exclusions and licence gate require no changes.
  [pnpm release-age policy](https://pnpm.io/settings#minimumreleaseage) · [Workspace policy](../pnpm-workspace.yaml)
- The public npm bulk advisory query returned no entries for the exact locked
  versions at qualification. The earlier PDF.js code execution advisory
  CVE-2024-4367 affected versions before 4.2.67. Recheck the pinned closure and
  Mozilla's published security updates before a deployment is qualified.
  [Reviewed advisory](https://github.com/advisories/GHSA-wgrm-67xf-hhpq) · [Mozilla security policy](https://github.com/mozilla/pdf.js/blob/v6.5.438/.github/SECURITY.md)

## Files and redistribution

The minimal candidate contains the **patched** outputs corresponding to `build/pdf.mjs`
(display), `build/pdf.worker.mjs` (parser) and `build/pdf.renderer.mjs` (renderer), plus
the matching notices. Start asset-free. Support an item from the optional data inventory
only through a separately qualified local byte map. Reject documents that need unavailable
assets, including when their absence would cause a silent font, color or image substitution.
The inventory describes the original package used for qualification.

| Package path | Inventory and notices |
| --- | --- |
| `build/pdf.mjs`, `build/pdf.worker.mjs`, `build/pdf.renderer.mjs` | Apache-2.0. Preserve `LICENSE`, embedded attribution and any applicable notices. Mark modified files and keep the exact upstream source, patches and offline build recipe with the corresponding source for the deployment. |
| `cmaps/` | 168 packed Adobe CMaps and `LICENSE` with Adobe's BSD-3-Clause terms. Preserve its copyright, conditions and disclaimer in source and binary distributions of these tables. |
| `standard_fonts/` | Ten Foxit Type 1 fonts under the PDFium BSD-3-Clause-style terms in `LICENSE_FOXIT`. Four unmodified Liberation Sans 1.07.4 TrueType files under GPL-2.0 with the Liberation font exception in `LICENSE_LIBERATION`. Keep those Liberation files out of the candidate. Their exception covers font embedding in documents. Any later redistribution needs separate licence review and corresponding font source. |
| `iccs/` | The `CGATS001Compat-v2-micro.icc` profile and its CC0-1.0 `LICENSE`. Preserve the notice if using the profile. |
| `wasm/` | `jbig2.wasm`, `openjpeg.wasm`, their two `*_nowasm_fallback.js` modules, `qcms_bg.wasm`, and `quickjs-eval.js` plus `quickjs-eval.wasm`. Keep the paired `LICENSE_*` and `LICENSE_PDFJS_*` notices for any later qualified component. JBIG2 combines Apache-2.0 and the PDFium BSD notice, OpenJPEG and its wrapper are BSD-2-Clause, and qcms and QuickJS and their wrappers are MIT. Exclude the QuickJS sandbox and both dynamic JavaScript fallback modules from the candidate. |

Retain notices for source included inside a bundle as well as for separate files.
The tagged parser imports the MIT Brotli JavaScript decoder. Its full notice lives in
the tagged source tree, outside the npm archive's notice inventory. Preserve it if
the patched parser retains that code. Apply the same rule to bundled decoder wrappers
and color-conversion code even when their separate Wasm assets are excluded.
[Parser Brotli import](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/core/brotli_stream.js#L16-L18) · [Brotli licence](https://github.com/mozilla/pdf.js/blob/v6.5.438/external/brotli/LICENSE_BROTLI)

The release also includes minified and legacy triplets, source maps, a scripting
sandbox, image-decoder entry points and viewer files. Use an explicit allowlist of
outputs and notices. Exclude these alternate entries as well as Node/native modules,
stock worker loaders, and any unqualified assets. The `webpack.mjs` helper
automatically creates only a parser worker and offers no sealed startup gate.
[Distribution recipe](https://github.com/mozilla/pdf.js/blob/v6.5.438/gulpfile.mjs#L3566-L3688) · [Stock webpack helper](https://github.com/mozilla/pdf.js/blob/v6.5.438/external/dist/webpack.mjs)

[Adobe CMaps](https://github.com/mozilla/pdf.js/blob/v6.5.438/external/bcmaps/LICENSE) · [Font provenance](https://github.com/mozilla/pdf.js/blob/v6.5.438/external/standard_fonts/README.md) · [ICC provenance](https://github.com/mozilla/pdf.js/blob/v6.5.438/external/iccs/README.md) · [JBIG2](https://github.com/mozilla/pdf.js/tree/v6.5.438/external/jbig2) · [OpenJPEG](https://github.com/mozilla/pdf.js/tree/v6.5.438/external/openjpeg) · [qcms](https://github.com/mozilla/pdf.js/tree/v6.5.438/external/qcms) · [QuickJS](https://github.com/mozilla/pdf.js/tree/v6.5.438/external/quickjs)

## Reproduce the input check and build offline

```sh
pnpm install --frozen-lockfile
pnpm exec vitest run packages/signing/src/pdf/pdfjs-inputs.test.ts
```

Use Node 24.23.0 and pnpm 12.25.1. For an air-gapped workspace, stage the verified
pnpm store in advance and use `pnpm install --offline --frozen-lockfile`. The
[input check](../packages/signing/src/pdf/pdfjs-inputs.ts) pins the manifest, root
licence and three modern module hashes. It verifies each local data group with
its exact file count and SHA-256 of sorted `path + NUL + hex(file hash) + LF`
records, using slash-separated paths relative to the package root. It rejects
changed, missing, substituted and extra entries in these groups. The verifier
covers these selected paths. Keep the assembly allowlist separate from the full
npm directory when preparing release artifacts.

A subsequent task should stage the tag's Git objects and the exact dependencies
in its `package-lock.json` before turning off network access. In a clean staging
checkout verify `git rev-parse HEAD` and `git rev-parse v6.5.438^{commit}` both
return the pinned commit. Verify the clean tracked tree, verify reviewed patches
with `git apply --check --index`, then apply them without three-way fallback.
Patch the modern build using the tagged entry points `src/pdf.js`,
`src/pdf.worker.js` and `src/pdf.renderer.js`. Use the fixed local build tools
and a network-denied builder with the upstream lock and staged dependencies.
Run the build twice from clean inputs and compare deployable bytes. Record the
source commit, patch digest, tool versions and hashes of the patched outputs
together in the deployment manifest. Treat the registry hashes as checks of the
original inputs. Validate the patched output against its own reviewed manifest.
Reject drift from either manifest or any entry outside the packaging allowlist.
[Source lockfile](https://github.com/mozilla/pdf.js/blob/v6.5.438/package-lock.json) · [Bundle wiring](https://github.com/mozilla/pdf.js/blob/v6.5.438/gulpfile.mjs#L572-L685)

## Sealed patch and packaged browser gates

1. `src/core/worker.js` installs parser handlers and sends `ready`. The normal
   created-worker path in `src/display/api.js` uses a typed-array probe and can
   switch to a fake worker on failure. The supplied-port path resolves
   immediately and ignores `ready`. Patch the supplied-port path to wait for real
   readiness, transferred-byte confirmation, and a post-setup acknowledgement
   that echoes a fresh per-job challenge with the pinned parser build identity.
   Check the exact caller-owned native port and remove the fake worker path.
   [Parser setup](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/core/worker.js#L63-L83) · [Parser ready](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/core/worker.js#L1120-L1127) · [Display paths](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L2184-L2264)
2. `src/display/worker_options.js` provides `rendererPorts` and `rendererSrc`.
   Take exactly one caller-owned native renderer port. Require a version-matched
   renderer handshake and supported capabilities on that port. Remove renderer
   URL creation. Gate `getDocument({ data })` and the actual
   `GetDocRequest` transfer on both handshakes within one bounded deadline.
   [Renderer options](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/worker_options.js#L34-L64) · [Renderer handshake](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/renderer_worker_proxy.js#L427-L505) · [Document transfer](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L420-L428)
3. Every page must obtain a renderer task and a successful `InitializeGraphics`
   acknowledgement. Reject absent tasks, lost workers, unsupported capabilities,
   failed graphics initialization and timeouts. Remove frame graphics initialization
   and operator execution even after startup success. Keep OffscreenCanvas drawing
   in the worker and limit the frame to presenting complete bitmaps. Disable font
   registration, system fonts, XFA, annotations, text layers, scripting, WebGPU and
   hardware acceleration. Apply strict source admission before rendering.
   [Graphics acknowledgement](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/renderer_worker_proxy.js#L90-L122) · [Frame graphics path](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L3434-L3493) · [Frame operator path](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L3558-L3600)
4. Admit PDF bytes only. Remove URL/range loading, worker URL loaders, stock
   binary fetchers and dynamic decoder fallbacks. Reject all five package/document
   base URLs (`docBaseUrl`, `cMapUrl`, `iccUrl`, `standardFontDataUrl`, `wasmUrl`)
   and disable `useWorkerFetch`. Patch remaining decoder paths, including
   synchronous ICC/QCMS fetching and dynamic no-Wasm imports. Turning off
   `useWasm` alone can select a dynamic import. Default to rejecting unsupported
   decoder requests. Bind any future local data provider to approved type, name,
   exact hash and bytes. Use an enforcing CSP and an opaque-origin sandbox.
   [Default binary factory](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/binary_data_factory.js) · [Decoder fallback](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/core/wasm_image.js#L67-L117) · [ICC fetching](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/core/icc_colorspace.js#L151-L191)

For the final bundled app, run the [verification matrix](signing-pdf.md#verification-matrix)
with synthetic fixture PDFs in pinned Playwright Chromium and supported interactive
browsers. Cover positive geometry, font, image and pixel cases. Force native parser
silence while the renderer stays healthy, wrong challenge/build replies, a dead or
mismatched renderer, failed graphics after renderer startup, worker loss, unsupported
assets and CSP enforcement. Assert no PDF byte transfer before both handshakes, no
operators on the frame, zero outbound requests, complete teardown and
`processing_unavailable` on startup or isolation failures. Verify the deployment
allowlist and bundled notices against the bytes actually delivered. Browser functionality
remains disabled until this gate passes.
