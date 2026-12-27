# Sealed browser PDF isolation

This contract covers sealed source admission, preview, candidate confirmation, assembly and
download verification. Sealed signing stays off by default and unavailable until the packaged
browser and deployment gates pass. A verified guest or member keeps authority in the signing
page. A PDF job receives only the PDF material and derived inputs needed for its operation.
[Signing workflow](signing.md#sealed-mode) · [PDF profile and verification matrix](signing-pdf.md#verification-matrix) · [ADR 0063](decisions/0063-sealed-browser-isolation.md)

## Repository and deployment boundary

At the T92 baseline, [Next Proxy](../apps/web/proxy.ts) emits `default-src 'self'`, a
per-request script nonce with `strict-dynamic`, a nonce for inline styles in production,
`object-src 'none'`, `base-uri 'none'`, `form-action 'self'` and
`frame-ancestors 'none'`. It does not declare separate frame or worker sources.
Frame sources fall back to `default-src`. Worker sources fall back through
`child-src` and `script-src` before `default-src`; Chromium can allow dynamic workers
through that inherited `strict-dynamic` script policy. The signing parent and frame
therefore use explicit worker directives. The development `unsafe-eval` allowance
is irrelevant to qualification. The dynamic [root layout](../apps/web/app/layout.tsx) retains its document
policy across client navigation. The [workspace layout](../apps/web/app/(workspace)/layout.tsx)
reads membership and renders the authenticated shell. The signing package's
[public export](../packages/signing/package.json) is Node-only. Keep these Next routes and
policies, the workspace shell and the Node entry out of the isolated frame.
[CSP worker fallback](https://w3c.github.io/webappsec-csp/#directive-fallback-list) · [Chromium dynamic worker check](https://github.com/chromium/chromium/blob/159.0.8154.6/third_party/blink/renderer/core/frame/csp/csp_directive_list.cc#L724-L726)

Enter signing through a full navigation to the canonical HTTPS broker page so the signing
parent gets its own response policy. Use the T109 same-origin ingress on Compose and before
Vercel. The broker owns member and guest signing requests, session checks, CSRF, artifact
transport and release audits. The browser sends each protected request from the parent to
that origin and accepts bytes only after the broker's release gate. Member custody follows
the verified Auth and active company session. The guest parent clears the invitation
fragment, performs the code exchange and owns the attempt-scoped session. Keep sign-out,
workspace changes and guest session revocation wired to abort the parent job.
[Deployment and route rules](signing-deployment.md#routing-and-process-boundaries) · [Private transfer](signing-service.md#artifact-transfer-and-verification)

Reserve a single immutable frame URL under the broker's signing namespace, for example
`/signing/browser/v1/<release-sha256>/frame.html`. Use a canonical path with no query,
fragment, range, redirects, alternate hosts, forwarding to Next, or alternate handlers.
Ship a static public HTML response even for guest use. The static handler has no access to
session resolution, signing databases, private signing services or uploaded bytes. Make
the ingress reject or strip credentials before forwarding that exact asset request and
disable caching at shared intermediaries and all service worker handling on signing paths.
The first network load retrieves the static frame. All further frame and worker assets are
local. Browser signing commands still require the canonical Origin, Host, session and CSRF;
opaque Origin `null` is never accepted as an application origin.

Use a fresh iframe with the literal `sandbox="allow-scripts"`, `credentialless` and
`referrerpolicy="no-referrer"` set before insertion. Require supported credentialless
semantics even for this same-origin navigation. Chromium starts the credentialless document
in an ephemeral storage partition separate from the parent session. Check both feature
presence on the iframe element and the frame's literal `self.credentialless === true`.
Require `self.origin === "null"` and denied cookie, storage and parent DOM access in the
qualified browser. Neither the initial asset request nor any permitted local URL dereference
has access to member or guest credentials. The frame receives no app scripts, route
parameters, private recipient information, keys, passphrases, submission openings, encrypted
transport, cookies, CSRF tokens, access tokens or storage capabilities. Add no service
worker, storage, network callbacks or telemetry.
[HTML iframe sandbox](https://html.spec.whatwg.org/multipage/iframe-embed-object.html#attr-iframe-sandbox) · [Chrome credentialless iframes](https://developer.chrome.com/blog/iframe-credentialless) · [Pinned Chromium interface](https://github.com/chromium/chromium/blob/159.0.8154.6/third_party/blink/renderer/core/html/html_iframe_element.idl#L66-L68) · [Chromium stable feature](https://github.com/chromium/chromium/blob/159.0.8154.6/third_party/blink/renderer/platform/runtime_enabled_features.json5#L707-L709)

## Bootstrap and enforcing policies

Deliver the signing parent's policy as an HTTP header. Use a fresh script nonce and
`strict-dynamic` for its signing UI, `default-src 'none'`, `connect-src 'self'`,
`object-src 'none'`, `base-uri 'none'`, `form-action 'none'`,
`worker-src 'none'` and `frame-ancestors 'none'`. The only `frame-src` is the exact
absolute HTTPS URL for the selected immutable frame path. If the parent UI needs styles,
permit its reviewed same-origin stylesheet or nonce the inline style. Keep the frame URL
static for the whole document lifetime and use no redirect, since CSP source path matching
differs after redirects. No other existing app route receives new permissions.

Serve the child response over HTTPS with an enforcing CSP of the following form. Replace
the placeholders with the base64 SHA-256 of the exact UTF-8 inline coordinator script and
the literal canonical parent HTTPS origin, including its port if nondefault.

```text
default-src 'none'; script-src 'sha256-<coordinator-hash>';
script-src-attr 'none'; worker-src blob:; connect-src 'none';
frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';
frame-ancestors https://<canonical-parent>; sandbox allow-scripts
```

Also send `Content-Type: text/html; charset=utf-8`, `X-Content-Type-Options: nosniff`,
`Cache-Control: no-store`, `Referrer-Policy: no-referrer` and
`X-DNS-Prefetch-Control: off`. Deny camera, microphone, geolocation, payment and
clipboard access in the delivered Permissions Policy. The build admits no styles, resource
hints, navigable links, nested frames, form elements, PDF-driven DOM or error/reporting
endpoints. Render only complete, checked `ImageBitmap` objects onto a fixed frame
canvas with `bitmaprenderer`. Top or sibling navigation, popups, downloads, forms and
nested frames are denied by policy. The trusted coordinator never assigns a location or
interprets a URL from a job message. All PDF-facing code runs in workers with no navigation
or DOM interface. Any frame reload, replacement or departure aborts the entire job and
closes the old channel. CSP and sandbox flags do not prohibit arbitrary script already
running in a frame from requesting its own navigation. This design relies on the integrity
and narrow API of the coordinator for that boundary.
[Frame sources](https://w3c.github.io/webappsec-csp/#directive-frame-src) · [Ancestor policy](https://w3c.github.io/webappsec-csp/#directive-frame-ancestors) · [Sandbox navigation flags](https://html.spec.whatwg.org/multipage/browsers.html#sandboxing-flag-set)

Use an HTTP navigation with its own policy. Local-document bootstraps such as `srcdoc`
and parent-created frame blobs inherit the initiating CSP and cannot relax it through a
second policy. The child creates its own blob URLs from verified JavaScript bytes and
starts native dedicated module workers with `new Worker(url, { type: "module",
credentials: "omit" })`. The creator's opaque origin and storage partition apply to
the blob lookup. The URL's serialized `null` is not an origin allowlist. The worker
inherits the frame's CSP for the local scheme. Inline coordinator scripts require the
exact hash and the worker directive allows only frame-minted blobs. Use single-file
worker bundles with no runtime imports, `importScripts`, child workers, eval, Wasm,
network loads or URL-based recovery paths. Check the whole build graph for these
restrictions as well as the headers. The worker policy's `blob:` source by itself
does not prohibit nesting if code were to create another blob. Only the coordinator
constructs workers. No PDF field, document bytes or message can supply a script source.
[CSP inheritance](https://w3c.github.io/webappsec-csp/#security-inherit-csp) · [Worker source directive](https://w3c.github.io/webappsec-csp/#directive-worker-src) · [Blob origin and partition](https://w3c.github.io/FileAPI/#originOfBlobURL) · [HTML dedicated workers](https://html.spec.whatwg.org/multipage/workers.html#dedicated-workers-and-the-worker-interface) · [Pinned Chromium worker policy inheritance](https://github.com/chromium/chromium/blob/159.0.8154.6/third_party/blink/renderer/core/workers/dedicated_worker_global_scope.cc#L262-L272)

Pin the actual browser binary. The workspace uses Playwright 1.65.1 and upstream lists
Chromium 159.0.8154.6, revision 1255, for Chrome for Testing and Headless Shell.
That Chromium tag exposes credentialless on the element and the window and marks an
opaque sandbox document potentially trustworthy when its underlying URL is trustworthy.
Its dedicated worker implementation propagates the starter origin and secure-context
status. Require `isSecureContext` and the needed platform support at runtime in the
parent, frame and workers, including Web Crypto in the isolated verifier, native
transferables, worker OffscreenCanvas graphics and frame bitmap presentation. A secure
URL alone supplies no runtime evidence. These are source checks against the pin. The
packaged browser test must measure this exact combination with unmodified browser
security settings and HTTPS certificate validation. Keep other interactive browser
versions disabled until qualified.
[Workspace pin](../package.json) · [Playwright binary manifest](https://github.com/microsoft/playwright/blob/v1.65.1/packages/playwright-core/browsers.json) · [Chromium secure origin](https://github.com/chromium/chromium/blob/159.0.8154.6/third_party/blink/renderer/core/loader/document_loader.cc#L2652-L2656) · [Chromium worker setup](https://github.com/chromium/chromium/blob/159.0.8154.6/third_party/blink/renderer/core/workers/dedicated_worker.cc#L552-L558) · [Secure contexts](https://html.spec.whatwg.org/multipage/webappapis.html#secure-context)

The release manifest pins the exact coordinator, workers, adapter, application build,
protocol and supported PDF profile. Derive the release URL from that manifest after
building the HTML. Keep the URL and manifest hash out of the hashed coordinator bytes.
The coordinator uses its immutable route to identify the release and the embedded
manifest inputs to verify each worker. Reproduce the offline build twice, record source,
patch and output SHA-256, and validate the installed HTML bytes, canonical headers,
bundled source hashes, MIME, manifest and asset allowlist before the broker can serve
the frame. Bundle verified worker bytes as inert base64 data inside the static
coordinator script and verify exact decoded lengths and hashes before making blob URLs.
Build digests are generated from worker bytes and passed to workers in the probe
binding, with a separate embedded build identifier compiled into each worker. The
parent loads its expected release selection from the trusted parent build. It checks
the matching build and profile in the frame and worker acknowledgements. The probe
establishes liveness and message binding. HTTPS, the reviewed release manifest and
the packaged bytes establish code provenance. A publisher able to replace both code
and response policy, a compromised parent, a browser defect or a hostile extension
is outside this boundary.

Use T90's exact `pdfjs-dist@6.5.438` modern reference bytes and source tag at
`0a4153349dc473ba950fc17941c5ca7eda43c1de`. Package the reviewed sealed patches
for the display adapter, parser and renderer together. Begin with the asset-free
subset, rejecting any document requiring unavailable font, color or image assets.
Remove the stock viewer, fake parser, alternate URL worker constructors, frame
operator paths and all remote or dynamic asset and decoder loaders. Pass only
`data` to `getDocument` with `stopAtErrors: true` and `enableXfa: false`. Disable
scripting, annotations, text layers, system fonts, font registration, WebGPU and
hardware acceleration. The verifier uses the T91 pins `pkijs@4.0.1` and
`asn1js@4.1.0` and the exact local ESM closure with explicit native Web Crypto.
The independent validator and writer use explicit browser entry points. Qualify
the pinned Cantoo 2.11.0 browser build separately from its qualified Node fixture
entry. Include Apache-2.0, BSD-3-Clause, MIT and any embedded third-party notices
and corresponding source and patches per the existing decisions. No runtime code,
dependencies, configuration or licence terms change in T92.
[T90 inputs and patch gates](signing-pdfjs.md#sealed-patch-and-packaged-browser-gates) · [T91 CMS inputs](signing-browser-cms.md#browser-entry-points) · [Writer qualification](decisions/0028-signing-pdf-tools.md#writer-qualification-on-2026-12-27)

## Version 1 message contract

Use closed schemas at both ends of every port, with an exact tag, allowed direction,
state and keys. Every protocol value is structured-clone data validated before use.
Enforce bounded arrays, exact buffer byte lengths, integer ranges, canonical lowercase
IDs and SHA-256 hex digests. Reject extra properties, optional fields outside the
designated variant, unknown tags or versions, shared or resizable buffers, arbitrary
JSON, strings from an input PDF, URLs, HTML, file names, error objects, handles and
unexpected ports or transferables. Treat all frame and worker replies as untrusted,
including replies from the expected port. Abort the whole job on any active-channel
protocol violation, with a generic `processing_unavailable` outcome. Ignore unopened
or already disposed channels.

### Connect and prove both workers

1. The parent creates a fresh 128-bit random job ID and a separate 256-bit random
   challenge with Web Crypto. It selects the operation, current review and artifact set
   from authenticated state. Install the frame load listener before adding the iframe.
   On the expected first frame load, capture the exact `iframe.contentWindow` and send
   once to that window a `connect` record with keys `v: 1`, `type`, `jobId`,
   `challenge` and `release`, transferring exactly one new `MessagePort`. Use
   `targetOrigin: "*"` solely for this message to an opaque target. It carries no
   PDF, metadata about the envelope or session capability.
2. The frame accepts `connect` only if `event.source === window.parent`, the source
   origin equals the one literal configured parent HTTPS origin, it is embedded, its
   secure context and credentialless checks pass, and exactly one port is present.
   It removes the window listener after acceptance. The frame replies on the new port
   only. No opaque-origin window message can establish parent trust, release content
   or authorize anything. The parent processes job data only from its retained end of
   the port it created for the captured frame. Navigation preserves a WindowProxy, so
   the parent checks its own frame generation and aborts on a second load even if the
   proxy still compares equal. Messages queued before disposal carry no authority.
3. The frame creates fresh native parser, renderer and independent validation workers,
   one instance of each per job. It binds each to its native Worker object and job and
   sends a separately generated random challenge plus a tiny disposable transferred
   sentinel. Require proof that the sentinel detached at the sender and arrived with
   its exact length and contents. Require matching protocol, compiled build, role,
   job and challenge on that worker's message channel after handlers are installed.
   The parser first emits native `ready`, then the patched supplied-port path proves
   transfer and post-setup readiness on the exact object used by `PDFWorker.port`.
   Stock `PDFWorker.promise` on a supplied port does not perform that proof.
   Provide the one native renderer through `rendererPorts` and omit `rendererSrc`.
   Require its acknowledgement and an actual empty OffscreenCanvas capability probe.
   Require validator readiness and Web Crypto support before the frame sends
   `ready` with the original job and challenge, the matched release and the three
   compiled worker build IDs. All job content stays in the parent until this step
   succeeds. The patched adapter also gates actual `GetDocRequest` transfer, beyond
   gating the public `getDocument` call. Each page additionally needs a renderer
   task with an affirmative `InitializeGraphics` result. Worker loss at any point
   fails the job even when startup was successful.
   [Upstream supplied-port setup](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L2184-L2191) · [Renderer graphics acknowledgement](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/renderer_worker_proxy.js#L90-L122)

The native workers receive only the minimum typed subset required by their role. Apply
the same strict envelope and per-operation validation at their wrapper boundary. Inside
that boundary the matched PDF.js parser and renderer may use their own pinned library
protocol. Route their messages only between the exact job-owned endpoints and gate
document and page operations by the wrapper's active slot. No library message is
forwarded directly to the parent.

### Bind, run, complete and release

After `connect`, every record has exactly the common keys `v`, `type`, `jobId`,
`challenge` and `seq` plus the listed variant fields. Each direction starts at sequence
1 and increments for every message. `bind` is the only record that establishes a
binding. Subsequent records carry `bindingDigest`, which the parent derives from the
versioned, canonical, length-delimited projection it selected. The projection fixes
operation, profile, exact review revision and commitment, ordered source, artifact and
ciphertext versions, current grant versions, and, for finalization, the exact attempt,
manifest, frozen head/count and certificate version. Use the existing review and
artifact binding rules to construct it. The parent's private table maps the digest to
company, envelope, live session generation and expected receipt context. Only the
digest and minimal technical slot records cross into the frame. The terms a frame
echoes cannot select a different artifact, recipient or approval.

| Message and direction | Additional payload and rule |
| --- | --- |
| `ready`, frame to parent | `release`, `parserBuild`, `rendererBuild`, `validatorBuild`. Exact values from the selected release, once after all startup proofs. |
| `bind`, parent to frame | `bindingDigest`, `operation` (`normalize`, `compose`, `confirm`, `assemble` or `verify`), `profile`, ordered `slots`. Each slot has exactly `slot` (zero-based), `documentId`, `documentVersion`, `inputs` and `pages`. Input descriptors have exactly `role`, `artifactVersion`, `byteLength` and `sha256`, in role order. Page descriptors are ordered by zero-based page index, with expected physical geometry when pinned and the approved field IDs and rectangles for that page. |
| `bound`, frame to parent | `bindingDigest`. Exact echo after profile, order and declared budgets are checked. |
| `slot-input`, parent to frame | `bindingDigest`, `slot`, `documentId`, `documentVersion`, `role`, `artifactVersion`, `bytes`. One exact-length fixed `ArrayBuffer` per record, in declared order. Roles are `source` for normalize, `normalized` and `approved-marks` for compose, `normalized`, `candidate` and `own-marks` for confirm, `candidate` and `issued-token` for assemble, and `final` and `verification-input` for verify. A canonical empty mark projection is explicit when there are no applicable fields. Only a pinned bounded public verification projection crosses for verify. Assemble accepts only the exact issued token and the same verification projection as part of that role's bounded schema. |
| `slot-checked`, frame to parent | `bindingDigest`, `slot`, `documentId`, `documentVersion`, `inputDigests` in role order. This acknowledges finite custody, never a release decision. Return it once after all the declared inputs for that slot pass buffer and digest checks. |
| `run`, parent to frame | `bindingDigest`. Exactly once after the complete ordered set has reached checked custody and the parent still owns current authority. No parser operation may start on a partial input set. |
| `slot-result`, frame to parent | `bindingDigest`, `slot`, `documentId`, `documentVersion`, `evidence` and, only for normalize, compose or assemble, `bytes` as one exact-sized transferred artifact buffer. The exact evidence schema depends on the operation below. Results arrive once per slot in order and are staged privately. |
| `complete`, frame to parent | `bindingDigest`, `resultSetDigest`, the independently measured ordered digest of the result evidence records and, where applicable, artifact byte hashes. Exactly once and only after all slots succeed and worker work for the request has settled. |
| `present`, parent to frame | `bindingDigest`, `resultSetDigest`, `slot`, `page` and increasing `viewId`. Allowed for normalize, compose and confirm only, when the complete validated set has been accepted and the parent still authorizes that exact view. One request at a time. The frame discards its previous visible bitmap before presenting the next page. |
| `presented`, frame to parent | `bindingDigest`, `resultSetDigest`, `slot`, `page`, `viewId`, `pixelDigest`. Exact acknowledgement after the full page bitmap is presented and agrees with the previously checked page evidence. |
| `cancel` or `finish`, parent to frame | `bindingDigest` if already bound, otherwise only the common fields for `cancel`. These request immediate shutdown and end the parent's acceptance of results. |
| `failed`, frame to parent | `bindingDigest` if already bound, `code` from `invalid_document`, `unsupported_document`, `processing_limit`, `verification_failed` or `processing_unavailable`. No other diagnostic data. Terminal in any active state. |
| `closed`, frame to parent | `bindingDigest` if already bound. Optional courtesy acknowledgement of completed teardown, never used to delay forced removal. |

Reject replies after cancellation, deadline, session/review change or teardown; reject
repeated sequences, slots or results, incorrect role counts, and mismatched IDs,
generation, challenge, source, digest, profile, slot or view ID. Validate the declared
length before cloning or transferring and the received buffer again before admitting
it to processing. Transfer only newly owned fixed-size, exact-range
`ArrayBuffer` instances with the buffer present in the message and in its transfer
list, never a whole backing buffer of an unrelated view. A successful send detaches
the sender's buffer. Keep any independently needed parent snapshot separate and
immutable, and release it as soon as its checks finish. Transfer complete renderer
bitmaps only to the frame. Close or consume each bitmap at the receiver, including
on cancellation or rejection. Never expose a partially drawn page or a partially
validated set. The parent independently checks exact result cardinality, ordered slot
bindings and result digests, then rechecks active session and live authority before
display, encrypting the complete set or sending any broker request.
[HTML message ports](https://html.spec.whatwg.org/multipage/web-messaging.html#message-ports) · [Window postMessage](https://html.spec.whatwg.org/multipage/web-messaging.html#posting-messages) · [Structured data and transfers](https://html.spec.whatwg.org/multipage/structured-data.html#transferable-objects) · [Bitmap consumption](https://html.spec.whatwg.org/multipage/canvas.html#dom-imagebitmaprenderingcontext-transferfromimagebitmap)

## Independent evidence and private marks

T61's [source admission](../packages/signing/src/pdf/source-admission.ts) checks
the authenticated review, the complete immutable ordered source snapshots, strict
layout, geometry, streams, resources and operators before rendering. Validate the
full grants and approved plan in the parent. In the independent validation worker
use the same T61 admission logic with a narrowly validated technical projection
of the checked review and slots. Qualify the browser adapter for equivalence with
the full-review entry point. It must preserve the complete set check, bounded stream
processing and the proof that the admitted snapshots belong to this exact job and
abort signal. No trust in parser recovery or a bare echoed hash substitutes for
that proof. Keep parsing, byte range checks, PDF writing and CMS work inside the
sandbox workers. Independently compute the output evidence over the actual bytes in
the validation worker, separate from the PDF.js parser/renderer and from the writer.
Use a pinned writer entry in the parser worker wrapper for normalization and candidate
authoring. The independent validator measures the written bytes and performs the
deterministic assembly and export checks in its separate worker. Use validated
structure plus rendered evidence and reject disagreements.

Each slot result's `evidence` uses precisely the fields for its bound operation.

| Operation | Exact evidence fields |
| --- | --- |
| `normalize` | `sourceSha256`, `normalizedSha256`, `byteLength`, `pages` with a geometry record and `backgroundSha256` per page. |
| `compose`, `confirm` | `normalizedSha256`, `candidateSha256`, `byteLength`, `coverageSha256`, `reservationOffset`, `reservationLength`, `pages` with a geometry record, `backgroundSha256`, `pageSha256` and ordered `marks` per page. Each mark has `fieldId` and `markSha256`. Compose measures all approved marks. Confirm independently reproduces and measures only the current signer's own marks and checks all approved rectangles for unchanged backgrounds outside them. |
| `assemble`, `verify` | `finalSha256`, `byteLength`, `pageCount`, `coverageSha256`, `tokenSha256`, `leafSha256`, `cmsIntegrity`, `issuanceBinding`, `wholeFileIntegrity`, `offlineTrust`. The first three verification outcomes are booleans and trust is `trusted`, `untrusted` or `undetermined`. |

Use the canonical T61 page geometry fields plus exact raster dimensions. Array
order is reviewed page order and the array length is the measured page count.
A `presented` pixel digest matches the checked background digest for normalize
and the checked candidate page digest for compose and confirm. Only a matching
profile with all required verification outcomes can be exported as verified. Derive geometry from the strict reader and compare it with the renderer
at the fixed profile resolution. Candidate pages must preserve the reviewed
normalized backgrounds outside approved rectangles. Reject clipping, unreadable
marks, wrong geometry, missing fields and indistinguishable placements.
[Normalized review](signing-normalized.md#authenticated-review-and-later-candidate-checks) · [Field placement and rendering](signing-placement.md#renderer-and-authority-checks)

In the trusted parent, authenticate the current signer's prior field receipt and private
submission against its independently held opening. Turn permitted values into a
bounded canonical mark projection for the approved rectangles using the reviewed mark
profile. The projection has only field ID, rectangle binding, dimensions and a
canonical raster mask or fixed approved mark codes. It contains no raw submissions,
openings, field text or contact details. A designated assembler can open other
submissions only in the parent under the separate assembler grant and key scope, then
produce only the approved visible marks. Each other signer sees the marks already in
the common candidate PDFs, and can reproduce and compare only their own fields.
The frame and native renderers receive only the approved mark representation needed
to draw or compare. Visible marks and authorized PDF content are intentionally
readable within that scope. The parent owns WCAG focus and the accessible confirmation interface.
Build its own-value labels from authenticated browser evidence, and describe other
marks only with approved public labels. Do not use a PDF text or annotation layer as
an accessible data source. Keep an explicit human confirmation bound to the complete
checked candidate set even if the signer changes the page displayed.
[Private field scope](signing-private-fields.md#browser-use-and-key-custody) · [Completed fields](signing-fields.md#rendering-and-deployment) · [Sealed final confirmations](decisions/0033-sealed-finalization.md)

Only the parent sees the externally authenticated manifest, issuer receipt and
protected transport. It derives the verification projection for the exact selected
slot from those sources, including expected covered-byte, full serialized token,
whole-file and historical leaf digests. Apply T91's bounded T37 detached SignedData
profile, strict DER and certificate checks and Web Crypto, using the actual covered
ranges, full token and authenticated historical leaf. Compare those worker measurements
again to the parent's receipt and artifact binding. A valid CMS signature or trust
result alone cannot confirm issuance. Trust is offline and may be undetermined.
In the assemble operation the parent can pass the exact token only after the issuer
authorizes and releases the complete ordered result set to the designated assembler.
The parent receives complete validated artifact bytes for sealed encryption or the
authorized explicit local export. Only the existing approved workflow can authorize a broker command or issuer
operation. The parser supplies evidence to that workflow.
[Browser CMS profile](signing-browser-cms.md#preconditions-for-detached-signature-verification) · [Download binding](signing-pdf.md#bind-each-download-to-authorized-issuance)

## Bounds and teardown

Apply the lowest limit across the source gate, envelope plan, placement, authenticated
payload format and PDF profile. Use at most eight ordered documents, 128 pages per
PDF and 200 per set, 8 MiB per source and 16 MiB per sealed artifact including a
candidate or final reservation. Keep the existing 32 MiB limit for each ordered byte
set, including normalized and candidate sets when both are needed. Bound keyless DER
decoding and the canonical token by the T91 profile. Bound technical descriptors by
1,024 fields, 200 pages and 1 MiB of serialized metadata per record, and reject a
mark projection over 16 MiB per slot or 32 MiB per set. Count role totals separately
and also reserve them against a single budget for controlled in-flight memory.
Limit each surface to 4,096 per side and 16,000,000 pixels and preserve T61's
128,000,000 raster pixels per document and 256,000,000 per set plus its stream,
decoder, object and operator budgets. Charge every surface at its checked
width × height × 4, including the visible bitmap. Admit one job per parent, one
active document and one page at a time. Charge pending inputs, structural decoder
and authoring buffers, results and all owned copies across the job against a
proposed 256 MiB ceiling on controlled allocations. Use transferable buffers,
release slot custody as processing advances and refuse allocations before they
exceed the remaining budget. This budget covers controlled allocations. Browsers
can use additional process or graphics memory. Package qualification must measure
peak process and graphics memory with repeat runs and exercise termination on the
lowest supported host. A release without resource headroom stays disabled.
[Shared PDF limits](../packages/signing/src/pdf/limits.ts) · [Geometry limits](../packages/signing/src/pdf/page-geometry.ts) · [PDF bounds](signing-pdf.md#isolation-and-bounds)

Proposed first qualification values are 5 seconds for navigation and startup proofs,
20 seconds maximum per processed slot across admission and later processing, and
165 seconds total (including startup, transfers, processing and completion). Charge
work against the slot deadline even during the full-set admission pass. Phase
deadlines never extend the total.
Check the same monotonic deadlines before sends, receives, allocations and result
acceptance. For interactive presentation after completion, allow a separately
bounded 5-second page display request with only one live request. A parent may
retain a completed display for the current review while its session is live. After 60 seconds without user interaction or on a locked or hidden page, clear display and require a newly authorized job
to resume. Treat message errors, CSP violations, startup or graphics failure, worker
error, user cancellation, revocation, page navigation, tab hiding, unload, logout
or loss of the protected request as terminal. Refuse sealed behavior if any required
primitive, profile, worker or frame isolation check fails. Offer a fresh authorized
retry under the same sealed path only.

On every terminal path, the parent first invalidates the generation and disables
confirmation and artifact release. Abort its protected requests, close its port,
remove listeners and detach the iframe without waiting for a courtesy acknowledgement.
Before orderly exit the frame closes its port, cancels PDF.js render tasks and
destroys loading tasks, closes discarded bitmaps, resets canvas dimensions,
terminates each owned worker and revokes all minted blob URLs. Revoke URLs after
confirmed boot when no longer needed and again on cleanup if still live. Ensure
forced frame removal destroys its dedicated workers and object-URL owner even if
the frame is unresponsive. Release parent and worker copies, clearing owned mutable
buffers where possible. Detached transfers, browser-owned resources, strings and
garbage-collected memory have no synchronous erasure guarantee. Clear the
accessible values, discard pending results and keep only fixed failure codes.
Use no console diagnostics, crash reporting, trace payloads, service worker queues
or durable browser storage for sealed jobs.

## Packaged qualification and implementation order

Use local TLS with a fixture CA trusted by the pinned browser and two exact origins,
with a second fixture host for denial probes. At the end-to-end gate, launch the
production Next build and real ingress/broker package with the isolated Supabase
profile on a disposable network. Feed the real immutable manifest and packaged
coordinator, adapter and workers through the supported deployment path. Before
arming a job establish positive controls for the fixture request observer and
script instrumentation. After static bootstrap, deny external egress and assert
zero frame and worker network requests at the browser and ingress or sink, including
blocked-at-source cases with the expected policy outcome. Record only fixed
assertions and counts. Use fresh frame, workers, ports and synthetic actor state
for each case. Disable traces, screenshots, video and request/console dumps.

| Test in the production package | Required assertion |
| --- | --- |
| Policy and session boundary | Inspect enforcing headers and the actual navigated frame. Positive control proves opaque origin, credentialless same-origin bootstrap, secure context, module workers with inherited CSP, OffscreenCanvas and bitmap presentation. Resolve an ordinary member or guest request in the parent with its disposable session. Put a sentinel cookie in the parent and prove the bootstrap request omits it and child code cannot read cookies, storage, parent DOM or session APIs. Deny alternate origin/port, nested hostile ancestor, unqualified HTTP and unqualified browser. |
| No connections or navigation | Verify HTTPS/static asset is the only frame request. Under the same policy use hash-pinned synthetic probe builds to test blocked fetch, XHR, WebSocket, beacon, external script/image/font, remote worker and package asset paths. Ensure no request reaches the sink. Check denial of nested frame, form, popup, download and top navigation. Verify there are no PDF-driven self-navigation targets, and a test-driven frame reload or removal invalidates the job. Deny malformed or redirected bootstrap routes, service worker control, and any attempt to authorize broker calls from opaque origin. |
| Bootstrap and message binding | Substitute a release, hash, worker, slot, ciphertext version, reviewed geometry or digest. Inject messages from a sibling, untrusted ancestor and a stale frame; send duplicate, skipped or wrong challenge/sequence, wrong sender, wrong port, extra transferable and out-of-order slot replies. Require zero effect and the contract's fail-closed handling. Verify buffer detachment only at the intended handoffs and no transfer of credentials or values. |
| Native worker and draw gates | In separate runs with the stock fallback input available to the test harness, remove only parser startup; allow native creation but withhold `ready` while renderer is healthy; send a wrong build/challenge or omit the transferred sentinel/probe acknowledgement; then independently fail renderer startup with parser healthy. All startup denials give `processing_unavailable`, zero artifact transfer across the frame port and zero PDF.js document transfers. Separately fail `InitializeGraphics` after startup or kill the renderer while a page is in progress. Assert zero operators drawn on the frame or parent, no fallback worker, bitmap, partial result or candidate acceptance. Instrument bitmap presentation separately from drawing. |
| Resources and cleanup | Test per-artifact and total bytes, pages, expanded streams, render dimensions, controlled allocation reservations, oversized protocol inputs, stalls and timeouts. Exercise early abort, normal finish, tab hide, user cancellation during transfer, worker crash, port closure, and revocation or navigation during a pending result and during display. Assert workers stopped, object URLs revoked or owner destroyed, ports closed, bitmaps released, frame removed, active memory reservations dropped and no late result or visible values. Repeat at maximum qualified workloads to check memory recovery. |
| Source, access and finalization | Run an ordered two-document, two-synthetic-signer control with shared preview-and-download grants, all five field types across the set and qualified rotated/cropped pages. Admit before rendering, produce approved normalized backgrounds, compare both candidates and each signer's own marks to the exact review, and exercise keyboard and accessible confirmation. Deny malformed or active PDF structures, excessive decoder work, swapped pages, stale evidence and changed or unreadable marks. Deny disjoint grants, other private openings, narrow or revoked access and assembly before the last slot commits. Release complete assembly only to the exact designated assembler. Prove that protected transit stays ciphertext, and the isolated database plus master key cannot open the sealed content. |
| Verification and export | With disposable synthetic certificates only, complete an authorized assembly and verify the current file, coverage, exact serialized token, historical leaf and whole-file hash against the authenticated receipt. Compare with keyless PDFBox and OpenSSL. Exercise missing or malformed DER, unavailable crypto, wrong leaf, valid same-leaf token substitution, wrong slot, shifted coverage, tampered padding and appended revision. Check separate trust outcomes and zero lookups. Repeat exact historical retrieval after rotation. |

Implement in this order:

1. Build the sealed-only T90 adapter and worker patches, T91 verifier and separate
   browser validator from pinned inputs. Qualify the admission projection against T61
   and the writer against the pinned profile. Freeze the manifest and offline assets.
2. Add the T109 signing parent and static frame route on the canonical ingress.
   Qualify headers, credentialless and secure-context behavior, blob inheritance,
   source and origin checks and both native worker startup paths on synthetic probes
   before accepting any PDF input.
3. Implement the closed ports, time and allocation accounting, presentation and
   teardown. Run the failure and isolation matrix on the packaged build. Then wire
   PDF admission, normalization, writing, validation and CMS comparison to those
   gated jobs.
4. Wire exact member and guest authorization, private fields, candidate confirmation,
   staged issuance, designated assembly and authenticated export. Run the synthetic
   end-to-end cases against isolated Supabase and qualify the operator's actual
   Compose or hosted ingress. Repeat for each supported interactive browser and
   deployment before enabling sealed signing.

The existing hosted workspace, database and browser workflow exercises the current app.
It cannot demonstrate this future packaged job. The implementation must run the new
Playwright cases using the actual release build and prove this boundary before activation.
