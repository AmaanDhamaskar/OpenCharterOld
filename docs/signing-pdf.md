# Preparing and verifying digitally sealed PDFs

This is the implementation contract proposed in [ADR 0028](decisions/0028-signing-pdf-tools.md)
for [SIG-1, SIG-5, SIG-6 and SIG-7](PRODUCT.md#8-signing-and-sending). The built-in signer
attaches one instance-certificate seal to each completed PDF. Drawn or typed fields show the
signer's recorded choices. The authenticated signing events and certificate of completion
carry the evidence for individual signers.

## Prepare the document that people will review

1. Pin each source to a selected document and immutable version, or accept direct browser input
   for sealed mode. Validate bytes by content. Require a static, unencrypted PDF with one
   unambiguous cross-reference revision. Reject parser repair, syntax warnings, malformed or
   duplicate object identities and dictionary keys, conflicting xref data, unsupported filters
   and trailing data. Inspect all serialized objects and reachable references, including nested
   resources, names, annotations and page dictionaries. A keyword search misses indirect and
   encoded objects.
2. Reject a prior signature, certification, timestamp, incremental revision, existing form,
   JavaScript, open or additional actions, external reference or stream, attachment, rich media,
   3D content, optional content and embedded viewer instructions. Preserve a previously signed
   original in place and direct the sender to a separately supplied unsigned source. Treat an
   unsigned signature field as an existing form. A new enrollment must use the supported static
   subset.
3. Rasterize visible pages inside the isolation boundary, standard mode with Poppler and
   sealed mode with PDF.js. Normalize the clipped page box and 90-degree rotations before field
   placement. Rebuild the PDF from those bounded pixels in a new document. Carry forward no
   input objects, annotations, actions, form values, metadata, filenames or fonts. Review this
   normalized rendition before recording the send decision, together with the exact source
   versions, document order, recipients, signing order and field plan.
4. Revalidate the [envelope plan](signing-plan.md) and run the
   [placement check](signing-placement.md) before immutable review and again at
   finalization. Compare declared counts and normalized geometry with the actual
   document and reject a mismatch. Reject positive-area overlaps on the same
   page across all five field kinds and all signers. Edges and corners may touch. Use the one-based page and integer page-relative geometry from the
   plan, transform it once into the PDF's page coordinates and check the final rectangle
   again. Clip field marks within their boxes. Render signatures, initials, dates and text
   with reviewed fixed-font drawing operations, and checkboxes with fixed strokes. Reject
   overflowing values, invalid geometry, unsupported glyphs and out-of-policy text controls.
   Keep values as data. Application-drawn appearances are static page content. Confirmations
   show the actual output pages as well as keyboard-accessible labels, field assignments and
   values. Check font fit, clipping, glyph rendering and readable pixel-level visibility
   on actual normalized and filled pages at review and finalization. Reject obscured,
   clipped or unreadable marks even with valid rectangles. Reposition or correct the field
   and obtain fresh approval if it changes the reviewed plan. Preserve placement and mark
   order across retries and parallel signing.

### Isolation and bounds

Reuse the [worker converter isolation model](converter-sandbox.md#isolation-and-limits) for
standard processing. Run parsing, rasterization, authoring and PDF verification in bounded
unprivileged children with a read-only runtime, disposable scratch, no network, no inherited
credentials and no key or service sockets. Launch fixed executables with argument arrays and
no shell, and use capped byte frames and result schemas. Abort the full process group on
timeout or cancellation. Fail closed when namespace, seccomp, scratch, stream limits or
cleanup checks fail. A separate private certificate operation consumes only a validated digest
and authorization context and has no PDF parser.

In sealed mode the authenticated browser page owns the passphrase, key and encrypted
transport. Put source policy checks, PDF parsing, page drawing, PDF writing and range
validation in dedicated, disposable workers owned by a sandboxed, opaque-origin frame.
The frame has no app session access, pop-up, download or top-navigation permission. Restrict
its allowed frame sources in the parent. Boot the matched parser and renderer modules and
approved runtime assets from pinned local bytes. Use an enforcing CSP for the frame and workers
that denies connections, external assets, forms and unrelated resource types. Run without the
stock PDF.js viewer, text or annotation layers, scripting, XFA, URL/range loading or remote
font, CMap and Wasm fetching. Keep parser and draw code away from the frame and parent's DOM.

Build a sealed-only PDF.js display adapter from the pinned source with these requirements.

- Start fresh native parser and renderer workers from the pinned bundles. Verify that
  the parser's `PDFWorker.port` is the exact native `Worker` created for this job. Stock
  PDF.js resolves `PDFWorker.promise` immediately for a supplied port and ignores its
  `ready` message. Patch the supplied-port path to wait for the actual parser's `ready`
  message with its typed-array transfer probe, sent after the parser installs its handlers.
  Then require an acknowledgement to a fresh per-job challenge from a probe handler installed
  by that same parser setup. Validate the echoed challenge and pinned parser build identity
  on the same native worker before resolving readiness. The probe carries no document data.
  Supply that exact parser to `getDocument`. Supply one caller-owned native renderer worker
  through `GlobalWorkerOptions.rendererPorts` with no `rendererSrc` fallback. Require a
  version-matched renderer handshake and supported capabilities on that worker as well.
  Within a bounded startup deadline, require both handshakes before calling `getDocument`
  with `data` and enforce the same gate at the `GetDocRequest` transfer. Reject a missing
  or mismatched acknowledgement, worker error or timeout with `processing_unavailable`.
  Disable fake-parser fallback in the sealed build.
  [Supplied-port initialization](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L2184-L2191) · [Parser handlers](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/core/worker.js#L73-L77) · [Parser ready message](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/core/worker.js#L1120-L1127) · [Document transfer](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L420-L428) · [Renderer handshake](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/renderer_worker_proxy.js#L427-L505)
- In the sealed build, require a renderer task and successful `InitializeGraphics`
  acknowledgement for each page. Replace the frame-thread graphics initialization and
  operator execution branches with rejection. Treat a missing task, false initialization
  result, worker loss, timeout or unsupported capability as a failure. Keep the exact source
  patch in the build and reject patch drift. A ready worker, or
  `RenderTask.isWorkerRendering` sampled before drawing, is insufficient because the stock
  code can drop the renderer task during graphics initialization.
  [Task selection](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/renderer_worker_proxy.js#L642-L666) · [Initialization](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/renderer_worker_proxy.js#L90-L122) · [Fallback branches](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L3434-L3493) · [Operator execution](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L3558-L3600)
- Draw PDF page operators using the renderer worker's OffscreenCanvas. Restrict the frame
  to coordinating bounded messages and presenting completed bitmaps. Use a bounded canvas
  without a supplied context, DOM filters, debugger or partial frames. Keep source font
  decoding and glyph drawing off the frame. Set `disableFontFace: true` and
  `useSystemFonts: false` to keep browser font registration out of the frame, and qualify the
  glyph and image paths in the worker subset. Reject features the worker cannot draw. Disable
  WebGPU and hardware acceleration in this profile.
  [Renderer worker](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/renderer_worker.js) · [Bitmap presentation](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/renderer_worker_proxy.js#L200-L217) · [Font face guards](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/font_loader.js#L425-L459)

The trusted parent assigns message ports, checks frame, job and document binding and
constrains input and output types and sizes. Discard partial results on any worker or CSP
failure. The parent enforces a deadline, terminates the job by tearing down the frame and
its workers, closes ports and returns `processing_unavailable`. The frame explicitly
terminates both caller-owned workers on orderly cleanup. Require denial tests on the
packaged browser build before activation.

Browser source admission needs a structural validation adapter for the supported single-revision
subset. Cross-check the classic xref table, object offsets, unique keys, graph bounds and stream
lengths before rendering. Reject xref streams and object streams for that initial browser source
profile, and reject disagreements between the inspector and renderer. `PDFDocument.load` with
`throwOnInvalidObject` and PDF.js `stopAtErrors` help surface parser failures. They cannot
enforce this profile by themselves. Qualify malformed inputs before enabling sealed mode. Use
strict pikepdf inspection and no recovery for standard inputs. A browser worker has bounded
inputs and outputs and can be terminated. Its process memory remains subject to browser
implementation limits.

Apply the lowest applicable ceiling from the draft and placement validators,
the PDF profile and the authenticated payload format at each stage. Check counts and
byte limits before buffering or allocating output. Enforce at most eight documents,
8 MiB per source PDF and 32 MiB aggregate source bytes. Inspect actual page counts of
at most 128 per PDF and 200 per envelope. Plan and placement checks also cap an
envelope at 64 recipients and 1,024 fields. Check each serialized field record
against its payload cap (64 KiB per standard record and 16 MiB per sealed
submission in the current formats). Geometry and rendered mark fit impose further
field bounds. Before allocating a surface, cap each render at 16 megapixels and
each side at 4,096 pixels. Bound cumulative render work and pixels, cross-reference
entries, object visits, recursion depth, decompressed data and every stream.
Cap each normalized, candidate and final artifact at 24 MiB for standard processing
and 16 MiB for sealed processing. Cap each ordered output set at 32 MiB total.
Count the reservation in candidate and final bytes. Apply authenticated format
overhead limits separately before decoding, including the sealed 16-byte tag.
Stream one document and one page at a
time. Start with the converter's 20-second maximum wall clock for a sandbox invocation, and
bound concurrency and total envelope work. Validate limits under the same deployment profile
and reject on overflow or deadline. Keep metrics and errors coarse, such as
`unsupported_document`, `invalid_document`, `processing_limit`, `verification_failed` or
`processing_unavailable`. Discard partial output and child diagnostics. Keep file names,
content, digests, field values, PDF bytes, signer evidence and stack details out of logs,
crash reports and telemetry.

## Seal the reviewed bytes

Prepare one PDF per document with exactly one instance signature dictionary, one classic
cross-reference table, no previous revision and one fixed-capacity hex `/Contents` reservation.
Save a newly created output with `useObjectStreams: false` and validate the resulting layout.
[Authoring options](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/api/PDFDocument.ts#L1954-L2007)
Finalize `/ByteRange`, object offsets, xref and EOF before hashing. Verify integer offsets and
length against the exact serialized structure, then compute SHA-256 over the full file with
only the `/Contents` hex token, including its delimiters, excluded. Require four nonnegative
safe integers, a range beginning at zero, two disjoint segments meeting the reservation's
boundaries, and a second segment ending at file length. The reservation is the one `/Contents`
of the reachable signature, with a fixed size and no ambiguous whitespace or extra entries.
Bind the digest to the exact bytes held for review and embedding. Do not rewrite, reserialize
or append after hashing.

The certificate adapter issues detached CMS from the eligible digest with a pinned certificate
version and signing profile. Pin the leaf and private key for the life of the operation.
Launch a fixed local helper linked to OpenSSL 3.5.10 in the private worker boundary. Supply the
32-byte binary SHA-256 digest and bounded authorization context over a private input pipe
or inherited descriptor. Resolve the key and passphrase from the worker secret boundary.
Pass neither digests nor secrets in argv, environment variables, filenames, URLs, logs,
traces or crash reports. Give the helper no network or access to PDF bytes. Suppress native
error output and return only fixed failures or a bounded CMS result over private IPC.

Initialize partial, detached, binary SignedData with `CMS_sign_ex` and a null content BIO.
Use `CMS_add1_signer` with the selected certificate, unrestricted RSA key, explicit SHA-256 and
`CMS_CADES` to add SigningCertificateV2. Keep signed attributes and suppress
S/MIME capabilities with `CMS_NOSMIMECAP`. Finalize without streaming using
`CMS_final_digest` on the original 32 digest bytes. Check the resulting profile and encode
DER with `i2d_CMS_bio`. The signing helper uses libcrypto directly so the digest never enters
the OpenSSL CLI's hex argument. [CMS setup](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/CMS_sign.pod) · [Prehashed finalization](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/CMS_final.pod#L15-L37) · [CAdES attributes](https://github.com/openssl/openssl/blob/openssl-3.5.10/crypto/cms/cms_sd.c#L449-L503) · [DER API](https://github.com/openssl/openssl/blob/openssl-3.5.10/include/openssl/cms.h.in#L119-L124)

The initial seal profile fixes the reservation at 32 KiB of decoded capacity, including the
selected chain. Start with a zero-filled reservation in that layout and reject oversized CMS.
The certificate adapter computes the canonical token from the exact DER it issues. Right-pad
the DER with zero bytes to the reserved capacity, encode two uppercase ASCII hex digits per
byte, and enclose the result in literal ASCII `<` and `>` with no whitespace. The resulting
token is exactly 65,538 bytes. Compute its SHA-256 in the issuer over those bytes, including
the delimiters and all padding, using the capacity fixed by the authorized seal profile.
This operation needs only the issuer's own DER and the profile. A PDF writer embeds the exact
token in place. The issuer never accepts a caller-supplied token or token digest.
[Node.js SHA-256 API](https://github.com/nodejs/node/blob/v24.23.0/doc/api/crypto.md#cryptocreatehashalgorithm-options) · [Web Crypto digest](https://www.w3.org/TR/WebCryptoAPI/#SubtleCrypto-method-digest)

Keep the covered-byte digest, the issuer's token digest and the whole-file SHA-256 as separate
evidence. In standard mode, the isolated worker recomputes all three from the final file
and checks the covered and token digests against the private issuer's result before release.
The private finalizer records that issuance evidence for each ordered document slot and
commits it with the completed artifact set, finalization and certificate references. The
completed artifact and certificate of completion remain separately protected. The certificate
of completion records the ordered whole-file hashes, recorded signers, UTC times and IP
provenance under the authorized audit evidence policy. It does not change the signed PDF bytes.

### Sealed mode

Keep sealed mode default-off. Follow the [signing workflow](signing.md#seal-the-exact-browser-prepared-pdf)
for guest re-verification, separate confirmations, authority and recovery. The administrator
needs live access to the entire set. Every signer needs `preview-and-download` for every
exact reviewed document version. Reject preview-only, disjoint and viewer-only plans
before upload, invitations or passphrase sharing. Keep other signers' private evidence
and routing information outside the candidate set and shared key.
Encrypt raw field submissions and private commitment openings in the
[separate browser-held key scope](signing.md#sealed-mode) for the precise
signer and designated assembler.

#### Authenticated artifact contexts

Derive each expected context from an independently authorized record. Bind company,
envelope, immutable review, purpose and a new exact resource GUID for each artifact
version. Map that resource to its document slot and source version. In standard mode
also bind the key version from [ADR 0031](decisions/0031-standard-envelope-payloads.md).
In sealed mode resolve the numeric revision and public parameters from
[ADR 0032](decisions/0032-sealed-browser-crypto.md) to the same immutable review.
For candidate and final resources, pin the attempt and slot before encryption
and bind the final resource to the issuance receipt. After encryption, commit
the exact ciphertext version to the manifest or completion record. Use a new
resource GUID for any replacement.

| Bytes | Standard payload purpose | Sealed payload purpose |
| --- | --- | --- |
| Exact input PDF | `input-pdf` | `document` |
| Exact normalized PDF shown for review | `normalized-pdf` required for persistence | `normalized-pdf` required |
| Exact frozen PDF with the empty signature reservation | `seal-candidate` required for persistence | `seal-candidate` required |
| Final PDF containing the issued token | `sealed-pdf` | `final-output` |

The normalized and candidate purpose bindings require implementation in the appropriate
versioned formats. Standard processing can keep intermediary bytes in bounded isolated
memory with checked provenance until persistence support exists. Sealed processing
requires these bindings before distributing either artifact. Never encrypt normalized
or candidate bytes as input or as final output. Keep generated display bitmaps transient.
Persisted previews also require their own purpose and resource. For signer-private
material, implement a separate, versioned authenticated context that also binds
the signer assignment, designated assembler and exact submission resource to the
company, envelope and immutable review. Resolve the context from authorized records
and use it with the separate browser-held key material. Keep sealed PDF and field
plaintext, previews, passphrases and keys in authorized browsers and out of Vault
and Agent paths.

#### Manifest and issuance

1. **Bind the reviewed and signed inputs.** Use a versioned canonical length-delimited
   encoding. The browser checks the encrypted source and normalized versions, ordered
   plan and individual consent and signature receipts. Use fresh secret blinding for
   commitments to guessable private values. Keep openings with their encrypted data.
   Bind the exact review, send decision and receipts to the frozen evidence prefix's
   expected head and count.
2. **Pin the candidates and authorizations.** Build the ordered candidates from the
   committed inputs. Add at least 128 bits of independent randomness to each candidate's covered
   bytes as an inert marker in the allowed PDF structure. The marker stays encrypted
   before export. Validate the reservation and ranges before hashing. The manifest
   binds format version and seal purpose, company, envelope, review revision and
   commitment, original send decision, frozen prefix and signature receipts, approved
   grant versions, ordered document slots and IDs, source and normalized versions,
   candidate resource and ciphertext versions, SHA-256 covered-byte digests, seal
   profile, certificate version and leaf fingerprint, approved assembler
   identity and an expiring unique finalization nonce. In each confirming browser, independently authenticate the
   pinned review and decrypt the pinned candidate set. Enforce the static PDF and
   seal profiles, including the exact empty reservation, covered ranges, byte and
   page limits, and recompute and verify the manifest and covered-byte digests.
   Confirm document order, versions, page identities and geometry against the
   pinned review. Match the candidate page backgrounds to the reviewed normalized
   pages and require all rendered changes to be confined to the approved field
   rectangles. Check placement and mark visibility on the rendered candidate
   pages. For each of the signer's own fields, authenticate the earlier signature
   receipt and verify its field commitment using that signer's own retained
   evidence or private submission and opening. Reproduce the expected mark from
   the bound value and placement using the approved renderer and compare it with
   the corresponding mark on the actual candidate. Each signer verifies their own
   fields using only their own private evidence. Fail closed before confirmation
   on unavailable or mismatched evidence, unsupported structure or a changed,
   obscured or unreadable mark. Each signer explicitly confirms the exact validated
   and displayed set. The current administrator independently checks the profile
   and review bindings and records separate sealing authorization for that same
   manifest and those audited views before issuance.
3. **Issue only from recorded finalization.** The private worker takes an authorized job
   reference. A company-scoped transaction checks the immutable records under the envelope
   lock, including approval, live authority, purpose and verification at confirmation,
   required receipts, consent, order, recorded candidates, frozen prefix head and count,
   expiry, revocation, current common document grants and current certificate version.
   Check candidate views and confirmations added after the prefix against their exact
   receipt references. Authorized appends leave the prefix checkpoint intact. Recheck at claim, before each slot issuance and before publication. Bind the
   stored one-time authorization to the entire manifest and each
   ordered digest. Resolve the certificate and valid digest from that authorization. The public
   exchange offers no key selection, CMS attributes, algorithm, generic digest, signature or
   key-operation endpoint. Reject stale, replayed, omitted, duplicated and swapped documents
   and cross-envelope or cross-company requests. Use a dedicated document-seal key, separate
   from other purposes. Store each immutable issuance receipt from the worker's successful
   operation keyed to the exact company, envelope, review revision, finalization, document
   slot and document ID. Record the manifest commitment, authorized covered-byte digest, seal
   profile, selected leaf certificate fingerprint and issuer-computed SHA-256 of the complete
   canonical `/Contents` token. Commit the exact bounded CMS result with its receipt and
   stage both in private issuer storage under one fenced attempt. Only the private issuer
   may recover an individual result and receipt on an exact retry. Keep CMS, canonical
   tokens and staged receipts out of all browser responses, status and audit reads and
   download paths while any slot is missing. If a crash occurs before recording a result,
   resume the identical authorization under a single owner and discard uncommitted output.
   A stale attempt cannot issue or publish further slots.
4. **Assemble and release.** Once every required slot has an exact durable result and
   receipt, authorize assembly under the envelope lock. Recheck live authority, source
   and common grants, expiry, revocation, active certificate and the exact complete
   ordered slot set. Bind the short-lived assembly authorization to the designated
   assembler principal and live session, assembly purpose, company, envelope, review,
   manifest, finalization attempt and exact result set. Confirm the assembler identity
   matches the approved review and manifest. Require the same live checks and a
   committed sensitive-access audit before each delivery or retry. Release only
   the complete ordered set to that assembler browser. A recipient session and a
   per-slot request cannot retrieve issuer results. The assembler checks each receipt
   against the frozen candidate, certificate and manifest, inserts the exact canonical
   token, and verifies the resulting local artifact against both issuer digests.
   Encrypt that exact final file and submit the ciphertext and browser-reported
   whole-file hash against the receipt. Bind final authenticated encryption to the
   receipt, PDF identity and manifest. Atomically publish one authorized envelope
   completion and the ordered final ciphertext versions only when every file has an
   eligible receipt and the exact approved common grants still hold. Recheck current
   document and purpose grants under the envelope lock at publication and at each
   artifact release. A revoked or narrowed grant blocks release for the attempt,
   including retry delivery. Recipient delivery and export reads release only the
   authorized published artifacts and permitted verification evidence. Copies already
   released remain available to their holders.

The server can attest current authorization and recorded approval, email-code authentication,
consent and signature confirmations, the exact commitments and ciphertext revisions received,
their ordering, the token it issued for each approved digest, and the associated audit events
and timestamps. A server-blind seal cannot establish what content the browser displayed, who
physically controlled it, whether the supplied digest describes any PDF, whether an uploader
encrypted the correct signed bytes or whether an authenticated signer knowingly approved the
document. An authorized set of compromised or colluding browsers could agree on a misleading
candidate. The instance key authenticates the issuance and PDF integrity outcome when a
recipient verifies the artifact. It cannot substitute for trust in the browser code, the
independent PDF verification, or the evidence of the people's actions.

## Verify a downloaded PDF independently

Use a fresh read of the exported file as the verifier's only PDF input. Give the bounded,
offline PDFBox 3.0.7 child on the pinned Eclipse Temurin JRE no key, writable runtime or
application session access. Open
a bounded random-access buffer with `PDFParser.parse(false)`. Require exactly one signature
field and one signature dictionary through the document catalog. Read the resolved signature's
`getByteRange()` and `getContents()` and cross-check them with an independent byte-level
reader of the constrained export profile. PDFBox exposes parsed values. The layout reader
must establish their exact locations and complete coverage before extracting any ranges.
[Strict parser](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/src/main/java/org/apache/pdfbox/pdfparser/PDFParser.java#L139-L151) · [Signature resolution](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/src/main/java/org/apache/pdfbox/pdmodel/PDDocument.java#L839-L876) · [Range and contents](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/src/main/java/org/apache/pdfbox/pdmodel/interactive/digitalsignature/PDSignature.java#L293-L327)

Validate the PDF header, final `startxref`, classic xref offsets, single trailer and exact EOF
boundary. Reject previous or hybrid xrefs, xref streams and object streams, duplicate keys or
objects, hidden or extra signature fields or dictionaries, unindexed objects, ambiguous stream
lengths and unparsed non-profile bytes. Use validated stream lengths to skip bounded payloads. Resolve the same catalog, field
and signature object as PDFBox. Require four directly serialized nonnegative integers, check
numeric bounds before converting or slicing, and require `[0, start, end, fileLength - end]`.
`start` and `end` are the exact boundaries of the sole signature dictionary's
`/Contents` hex token including its delimiters. The signed intervals cover every other
byte in this file. Reject any disagreement, noncanonical token length or spelling, malformed
range or appended revision, even when the older covered revision has a valid signature.
Hash the raw token slice `[start, end)` from the file, with its delimiters and padding.
After validating the layout, decode the token and extract the covered bytes. Require exactly
one canonical DER CMS object followed only by zero padding to capacity. Check the detached
profile, signer count, algorithms, signed attributes and the SigningCertificateV2 binding
to the selected leaf. Match that leaf to the authorized
receipt when available. In a separate keyless process use OpenSSL
`cms -verify -binary -inform DER -content <covered-bytes>` with the detached DER input and
`-noverify` for the integrity-only pass. Keep content, attribute and signature verification
enabled. Supply bytes through private descriptors or private scratch and discard verified
content output and diagnostics. Check CAdES attributes explicitly for integrity-only
verification, since the CLI's verification `-cades` requires certificate validation.
Compare the whole-file hash to the certificate of completion when available. In sealed mode
the browser uses its constrained local parser and PKI.js. Use the PDFBox and OpenSSL path
for exports opened by authorized receivers or synthetic offline tests.
[CMS verification options](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man1/openssl-cms.pod.in#L524-L567) · [CAdES option constraints](https://github.com/openssl/openssl/blob/openssl-3.5.10/apps/cms.c#L809-L820)

Report PDF and CMS integrity, authorized issuance binding, whole-file receipt match and
certificate trust as separate results. Trust requires a
locally configured root or explicit out-of-band leaf pin, compatible key usage and policy,
validity at the evaluated time and applicable revocation evidence. For chain verification,
provide the approved roots and intermediates explicitly, disable system trust when testing and
keep fetching disabled. Never infer trust from a chain or root bundled in the file. A
self-signed certificate ordinarily has unknown trust. A known revocation, expired certificate
or unsuitable key policy fails the corresponding trust check. Missing revocation evidence
under an offline policy yields an undetermined result. The application audit time and CMS
signing time do not establish a trusted external timestamp. This profile makes no long-term
validation or qualification claim.

### Bind each download to authorized issuance

Require a live, audited export scoped to each requested document. A current administrator
explicitly requests the exact completed revision and certificate. A verified recipient
can request only their assigned completed artifacts and permitted evidence under the original
share and current grants. Commit the export audit before releasing the artifact and its
evidence. Return a scoped projection from the signing service's stored issuance receipt
and completion record over the authenticated export session. Keep it within the current
company, document, recipient and purpose grants. Bind the projection to the authorized
company, envelope, exact review revision, finalization, ordered document slot and document
ID, manifest commitment, covered-byte SHA-256, issuer-computed canonical token SHA-256,
seal profile, pinned leaf fingerprint and released artifact version. The sealed response
also identifies the receipt and the expected ciphertext version and context. Obtain these
bindings from committed issuance and release records. For sealed publication, the uploader
supplies only the ciphertext and reported whole-file hash.

The recipient browser checks the trusted export selection against the authenticated
projection and checks the artifact version and, in sealed mode, the authenticated encryption
context when decrypting. After validating full current-file coverage and the canonical
reservation, recompute SHA-256 over the covered bytes and separately over the exact serialized
token bytes, including delimiters and padding. Compare both digests and the SHA-256
fingerprint of the verified CMS leaf's DER certificate with the authenticated issuance
evidence for that exact slot. Use the historically pinned leaf after certificate replacement
and report its trust result separately. Check the recorded whole-file hash independently.
Fail with `verification_failed` on missing or mismatched evidence before presenting a verified
export. This includes a different valid seal over identical covered bytes from the expected
leaf even when the uploader-reported whole-file hash matches. Standalone offline verification can
establish integrity and evaluate certificate trust. An authorized issuance match also requires
the authenticated evidence for the requested slot.
[Signing authorization and export contract](signing.md#seal-the-exact-browser-prepared-pdf)

## Deployment and certificate replacement

Configure a dedicated document-seal certificate using worker-only secret configuration. The
default setup generates a local self-signed certificate with a non-CA RSA key of at least
3,072 bits and digital-signature usage. Only the deployment owner can install and activate
a replacement PKCS#12 bundle with the matching private key, leaf and intermediates. Use OpenSSL `req -x509` and
`pkcs12 -export` for setup. In the restricted certificate adapter, verify the bundle MAC
and inspect the authenticated safes and bag types with the public PKCS#12 APIs before calling
`PKCS12_parse`, which returns only the first matching key. Require a bounded, unambiguous
bundle with one key bag and one matching leaf. Reject unsupported or nested safes and
ambiguous leaf selection. Check the key with `X509_check_private_key` and validate the
algorithm, usage, validity, selected chain and CMS size before activation. Read secret
material from the deployment secret boundary in a dedicated short-lived process or secret
provider. Keep private keys outside PDF tools, Vercel, browsers, Supabase, CLI arguments,
URLs and logs. [PKCS#12 APIs](https://github.com/openssl/openssl/blob/openssl-3.5.10/include/openssl/pkcs12.h.in#L172-L186) · [First match behavior](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/PKCS12_parse.pod#L46-L56) · [Key matching](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/X509_check_private_key.pod)

Record the deployment owner's authorized activation with the replacement's public
fingerprint, version and trust-relevant public metadata. Separately record the envelope
administrator's sealing authorization for the exact manifest and pinned active certificate.
A finalization attempt uses only its pinned certificate. Retain historical public certificates
for verification and retire old key material according to deployment policy. Revocation or
a change in active certificate invalidates unfinished authorizations under the old version.
If the certificate, isolated runtime or verifier is unavailable, report a fixed private
operation failure and leave the envelope unreleased. Owner installation and the sealed
feature setting are proposed configuration, with no configuration or package changes in this
documentation task.

## Verification matrix

Use only synthetic documents, actors and test mailboxes. Generate an ephemeral test root,
leaf and unrelated replacement for each test run with OpenSSL in mode-0700 scratch under a
restrictive umask, supplying the bundle passphrase through a private descriptor. Keep the key
files, passphrases, sign requests, response bodies and commands with secret data off stdout
and stderr. Disable traces, screenshots, video, artifacts and live providers for these tests.
Use separate subprocesses for issuance and verification, no default trust roots or network,
and remove the private directory on normal return, abort and failure. Store only expected
result codes and synthetic fixture descriptions.

| Coverage | Passing and denial cases |
| --- | --- |
| Source inspection and authoring | Compare server and browser on a supported static control. Render rotated and cropped pages, multiple documents in order, all five field kinds, parallel and ordered signers and boundary coordinates. Reject source forms, existing signatures, encrypted and incremental PDFs, malformed xref and duplicate objects, active content, incorrect MIME, oversized images, bomb streams, timeout, network attempts, substituted pages and inconsistent field assignments. Test actual no-network and filesystem confinement with the worker image and the browser build. |
| Certificate and output | Exercise self-signed integrity with unknown default trust, explicit leaf pin, a separate approved chain, wrong trust root, multi-key and ambiguous bundles, mismatch on import, rotation during a job, wrong key usage, expiry and simulated revocation evidence. Compare a synthetic covered-byte digest supplied through private IPC with the signed messageDigest attribute. Confirm bounds and fixed failures for invalid requests, and assert with a synthetic sentinel that argv, environment and diagnostics contain no digest or secret. Verify a real static export with the independent PDFBox and raw-layout checker and the detached CMS with OpenSSL. Confirm that the browser independently reaches the same integrity result. |
| Tampering | Modify a covered page or field, the CMS bytes, padding and range offsets. Reject shifted holes, ranges excluding extra bytes, numeric overflow, extra or ambiguous signature objects, truncated data, appended payload, omission or reordering of documents and substitution of a seal from another document. Append a structurally valid revision to a previously verified file, authenticate the original revision in the harness, and require current-file rejection. Alter an audit event and require chain validation to fail. |
| Sealed access and finalization | Complete a sealed export in isolated Chromium against local Supabase with disposable certificates and authenticated synthetic signers. Prove the database plus master key cannot decrypt it. Capture only fixed privacy assertions that the parser frame makes no requests and the server receives ciphertext and scoped commitments instead of PDF, values or keys. Deny wrong-company, wrong-purpose, stale, replayed or missing evidence, swapped document hashes, altered recipients, post-approval edits and arbitrary digest submissions. Test a shared two-PDF set where both signers have both document grants and each has fields on a separate PDF. Deny two PDFs with disjoint document grants before ciphertext upload, invitations or passphrase sharing. Revoke or narrow one grant after approval and after confirmation in separate cases. Deny candidate or final artifact release and retry delivery, and prevent any pending completion. Test concurrent issuance, abort halfway through multiple documents, retry and ciphertext tampering. Before all slots are staged, request the committed slot as a verified recipient and as the designated assembler through status, retry and artifact reads. Require zero result, token or receipt disclosure and zero publication. Exercise authorized complete-set assembly and verify that the recipient can use issuance evidence only after publication. Require local verification failure on an unrelated artifact. |
| Download issuance binding | Download the correct artifact with current grants and matching authenticated evidence. Reject missing evidence and wrong company, envelope, revision, finalization, slot, covered digest, token digest or certificate. Substitute a different valid PDF issued by the same certificate for another slot in the same envelope, then one from another envelope. In each sealed case, encrypt the substitute under the target artifact context and report its correct whole-file hash while keeping the target slot's committed issuance evidence. Confirm that file hash, CMS, coverage and leaf checks can pass and the covered-digest mismatch still prevents a verified export. Test an exact historical export after certificate replacement. |
| Exact token binding | In two separate synthetic issuances, sign the same frozen candidate using the same disposable leaf and key. Use distinct controlled signing times in the fixture to obtain different valid CMS results without changing the covered bytes. Leaf fingerprints, covered digests, ranges and canonical token lengths must agree, and both intact PDFs must pass independent CMS and layout verification. Encrypt the export from the second issuance under the first artifact's authenticated context and report its correct whole-file hash. Keep the first issuance receipt and require `verification_failed` on the recomputed token digest. Verify that exact retrieval and retry of the first result still pass. Reject lowercase hex, whitespace and alternate padding or reservation length even when the decoded CMS can verify. [OpenSSL signing time](https://github.com/openssl/openssl/blob/openssl-3.5.10/crypto/cms/cms_sd.c#L865-L870) |
| Browser worker isolation | In a fresh frame per case, run a valid PDF as a positive control and confirm native parser and renderer handshakes, successful worker graphics initialization and zero frame-side PDF operator runs. Fail only the parser worker startup while the fake-worker module remains available. Separately create the expected native parser worker successfully, keep a working renderer through its ready handshake and withhold the parser's ready message until timeout. Also test a missing probe acknowledgement or a wrong parser build identity after the ready message. Then fail only the renderer worker startup while the parser handshake succeeds. Require `processing_unavailable` and zero PDF bytes sent to the PDF.js parser in each startup case. With both workers healthy at startup, fail only renderer graphics initialization, and separately terminate the renderer after initialization. Require `processing_unavailable`, no frame-side PDF operator runs and no candidate or partial output. In every case check worker, frame and port cleanup. Run these probes against the packaged browser build, with instrumentation that distinguishes frame bitmap presentation from PDF drawing. |
| Runtime compatibility | Repeat the offline fixtures in Node 24 on Linux x86-64 and arm64 with the intended worker image and the checksum-pinned Temurin verifier runtime, and in the pinned Chromium and supported browser builds on a secure origin. Exercise packaged assets, the output parser, bounded resources, the certificate chain and setup, CSP and lifecycle cleanup. Run a pinned image with network disabled for the PDF lane. The existing Ubuntu hosted workflow checks project health and its current database/browser paths. Provision and exercise the PDF-specific fixtures separately when implementing the proposal. |

Also test the lowest limits on actual source and output bytes, including a sealed PDF above
16 MiB but within 24 MiB. Test cross-purpose and cross-resource substitutions, unreadable marks,
overlapping fields and the [two-signer acceptance case](decisions/0033-sealed-finalization.md#two-signer-acceptance-case).

Run frozen install, lint, typecheck, unit tests and offline evals through the current workflow
for this documentation change. When implementing the feature, run the matrix and the isolated
database and browser suites for changes to authority, workflow or UI before enabling either
signing path.
