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
4. Revalidate the [envelope plan](tasks/M4/M4-T02-envelope-plan.md) against normalized page
   counts and dimensions. Use the one-based page and integer page-relative geometry from the
   plan, transform it once into the PDF's page coordinates and check the final rectangle
   again. Clip field marks within their boxes. Render signatures, initials, dates and text
   with reviewed fixed-font drawing operations, and checkboxes with fixed strokes. Reject
   overflowing values, invalid geometry, unsupported glyphs and out-of-policy text controls.
   Keep values as data. Application-drawn appearances are static page content. Confirmations
   show the actual output pages as well as keyboard-accessible labels, field assignments and
   values. Preserve per-document placement and mark order across retries and parallel signing.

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
transport. Put source parsing, canvas rendering, PDF writing and range validation in dedicated,
disposable workers in a sandboxed, opaque-origin frame without app session access. Boot only
pinned local assets. Use an enforcing CSP for the frame and workers that denies connections,
external assets, forms and unrelated resource types. Keep parser code in workers without DOM
or navigation access. Give the frame no pop-up, download or top-navigation permission, and
restrict its allowed frame sources in the parent. Run without the stock PDF.js viewer, text
or annotation layers, scripting, XFA, URL/range loading or remote font, CMap and Wasm fetching.
Load the matched worker, approved runtime assets and content as local bytes. PDF.js can fall
back to a same-thread fake worker after startup failure. In the frame, await the configured
`PDFWorker.promise` within the startup deadline and verify its `port` is a native `Worker`
from that frame before passing PDF bytes and that exact worker to `getDocument`. On failure,
discard the worker and frame and return `processing_unavailable`. The trusted parent assigns
message ports, checks the frame and job binding and constrains input, output types and sizes.
Keep incoming source bytes out of the parent's DOM. Fail closed on CSP, worker or capability
failures. Require the network denial and worker startup failure probes on the actual
packaged browser build before activation. [PDF.js worker startup](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L2155-L2264)

Browser source admission needs a structural validation adapter for the supported single-revision
subset. Cross-check the classic xref table, object offsets, unique keys, graph bounds and stream
lengths before rendering. Reject xref streams and object streams for that initial browser source
profile, and reject disagreements between the inspector and renderer. `PDFDocument.load` with
`throwOnInvalidObject` and PDF.js `stopAtErrors` help surface parser failures. They cannot
enforce this profile by themselves. Qualify malformed inputs before enabling sealed mode. Use
strict pikepdf inspection and no recovery for standard inputs. A browser worker has bounded
inputs and outputs and can be terminated. Its process memory remains subject to browser
implementation limits.

Start with proposed ceilings of eight input PDFs, 8 MiB per PDF, 32 MiB total source bytes, 128
pages per PDF and 200 per envelope. Enforce whichever bound is lower if the envelope plan uses
a stricter limit. Before allocating a surface, cap each render at 16 megapixels and each side
at 4,096 pixels. Bound cumulative render work and pixels, cross-reference entries, object
visits, recursion depth, decompressed data and every stream. Set per-document output caps of
24 MiB and aggregate 32 MiB, including signature space. Stream one document and one page at a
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
Finalize `/ByteRange`, object offsets, xref and EOF before hashing. Verify integer offsets and
length against the exact serialized structure, then compute SHA-256 over the full file with
only the `/Contents` hex token, including its delimiters, excluded. Require four nonnegative
safe integers, a range beginning at zero, two disjoint segments meeting the reservation's
boundaries, and a second segment ending at file length. The reservation is the one `/Contents`
of the reachable signature, with a fixed size and no ambiguous whitespace or extra entries.
Bind the digest to the exact bytes held for review and embedding. Do not rewrite, reserialize
or append after hashing.

The certificate adapter issues detached CMS from the eligible digest with a pinned certificate
version and signing profile. Pin the selected leaf and private key for the life of the
operation. Reserve up to 32 KiB for DER including the selected chain, and reject oversized
CMS output. Write only the encoded DER and zero padding inside the reserved hex token.
Require a canonical DER object with only the permitted trailing zero padding. Recompute the
covered digest and the whole-file SHA-256 before release. Treat them as different evidence.
Standard mode computes and verifies both in the isolated worker. The completed artifact and
certificate of completion remain separately protected. The certificate of completion records
the ordered document hashes, recorded signers, UTC times and IP provenance under the
authorized audit evidence policy. It does not change the signed PDF bytes.

### Sealed mode

Keep sealed mode default-off. Pick PDFs directly in the browser and use an out-of-band
passphrase and the shared signing encryption design. Encrypted source, candidate and final
records use distinct authenticated contexts that bind company, envelope, revision, document
ID and purpose. Their plaintext, field values, decrypted metadata, passphrase and key never
enter server processing, storage, URLs, traces or the certificate boundary. Sealed material
stays out of Vault ingestion, search, extraction, embeddings, analytics and Agent access.
Disable any parser asset request to external hosts.

The initial shared-key profile requires the current authorized sender and every required
signer to have explicit document grants covering the entire sealed source and candidate set.
Everyone intended to receive the shared passphrase must be authorized for every artifact it
can decrypt. Field assignments grant no document access. Check these conditions against the
same plan and grant versions in the browser before any sealed upload and on the server before
accepting ciphertext. Reject an incompatible plan at admission. For example, if signer A may
access only PDF A and signer B only PDF B, reject the envelope before uploading either PDF,
creating guest invitations or sharing the passphrase. Require recorded approval of the exact
reviewed revision and recheck the grants before artifact distribution or enabling the
out-of-band passphrase handoff.

1. **Review and collect.** The browser commits to the encrypted source set, exact reviewed
   envelope and ordered plan. Use a versioned canonical length-delimited encoding and random
   secret blinding for commitments that would otherwise expose guessable private values. Keep
   the openings with encrypted envelope data. The server stores the reviewed manifest's
   commitment, ciphertext versions, opaque document order, recipient authorization and recorded
   send decision. On access, the browser checks decrypted sources and plan against those
   commitments. Each signer verifies the purpose-limited guest link and email code, records
   electronic consent, reviews their assigned fields and explicitly confirms the signed values
   bound to that reviewed revision. Freeze the event set after all required steps and required
   signer ordering have been satisfied.
2. **Confirm the exact final candidate.** An authorized browser assembles and encrypts the
   complete PDF candidates from the immutable source and plan and all confirmed field values.
   Add a fresh random, nonsecret-in-export marker to each candidate's covered bytes before
   hashing. The marker stays encrypted before export so a hash of guessable content cannot be
   reproduced from server metadata alone. Define a finalization manifest with a version and
   seal purpose, company and envelope IDs, exact review revision and commitment, collected
   event head, approved document grant versions, ordered opaque document IDs, their SHA-256
   covered digests, encrypted candidate versions, seal profile, certificate fingerprint and
   an expiring finalization nonce. Keep signer and PDF plaintext outside the manifest.
   Require the current authorized sender and all required signers to explicitly confirm the
   same manifest and ordered digest set in their own authenticated browser sessions. Before
   releasing a candidate, verify the current common grants and the requester's exact document
   grant, session, purpose and stage.
   Each confirmer decrypts the same frozen set under those grants, checks it against the
   pinned plan and approvals, validates the candidate profile, recomputes each digest and
   reviews the rendered pages. Changes to versions, recipients, document grants, order,
   approval, events, digests or certificate selection require a new finalization and fresh
   applicable confirmations. A scope change also requires fresh admission and approval. Retain
   the original draw inputs under encryption and require confirmation for replacements.
3. **Issue only from recorded finalization.** The private worker takes an authorized job
   reference. A company-scoped transaction checks the immutable records under the envelope
   lock, including approval and current authority, guest purpose and fresh verification,
   required confirmations, consent, order, recorded candidate, event head, expiry, revocation,
   current common document grants and current certificate version. Recheck on claim and
   before publication. Bind the stored one-time authorization to the entire manifest and each
   ordered digest. Resolve the certificate and valid digest from that authorization. The public
   exchange offers no key selection, CMS attributes, algorithm, generic digest, signature or
   key-operation endpoint. Reject stale, replayed, omitted, duplicated and swapped documents
   and cross-envelope or cross-company requests. Use a dedicated document-seal key, separate
   from other purposes. Render only bounded CMS responses and expose the derived receipt only
   to an authorized browser on the same operation. Reuse an exact durable receipt across
   retries. Stage all document receipts together. If a crash occurs before recording a
   result, resume the identical authorization under a single owner and never publish results
   from competing attempts.
4. **Assemble and release.** The authorized browser checks each receipt against the frozen
   candidate, certificate and manifest, inserts CMS within the reservation and verifies the
   resulting local artifact. Encrypt that exact final file and submit the ciphertext and
   browser-reported whole-file hash against the receipt. Bind final authenticated encryption
   to the receipt, PDF identity and manifest. Atomically publish one authorized envelope
   completion and the ordered final ciphertext versions only when every file has an eligible
   receipt and the exact approved common grants still hold. Recheck current document and
   purpose grants under the envelope lock at publication and at each artifact release. A
   revoked or narrowed grant blocks release for the attempt, including retry delivery. Store
   retry receipts and enforce grants on event and export reads. Keep partial or revoked results
   unreachable by the service. Copies already released remain available to their holders.
   On download the browser checks the encrypted artifact's context and the recorded hash,
   then independently checks PDF coverage, CMS integrity and the expected certificate. Only
   display a locally verified result after these checks pass.

The server can attest current authorization and recorded approval, email-code authentication,
consent and signature confirmations, the exact commitments and ciphertext revisions received,
their ordering, issuance of CMS for the approved digests, and the associated audit events
and timestamps. A server-blind seal cannot establish what content the browser displayed, who
physically controlled it, whether the supplied digest describes any PDF, whether an uploader
encrypted the correct signed bytes or whether an authenticated signer knowingly approved the
document. An authorized set of compromised or colluding browsers could agree on a misleading
candidate. The instance key authenticates the issuance and PDF integrity outcome when a
recipient verifies the artifact. It cannot substitute for trust in the browser code, the
independent PDF verification, or the evidence of the people's actions.

## Verify a downloaded PDF independently

For the OpenCharter export profile, use a fresh read of the exported file as the verifier's
only PDF input. An independent PDF reader such as pyHanko opens in strict mode with decode
limits and resolves exactly one active signature. Require one PDF revision and
`SignatureCoverageLevel.ENTIRE_FILE`. In addition, check the exact range count, numeric bounds,
offsets and hole with regard to the serialized signature token. Reject overlapping,
disconnected, shortened or out-of-bounds ranges, duplicate dictionaries or signature fields,
unexpected padding, mismatched certificate fingerprints, and any content after the final
revision. Reject a well-formed appended revision even when a verifier can authenticate an
older covered revision. Do not use a generic viewer's green icon as an acceptance criterion.

Extract one DER CMS object and the concatenated covered ranges from the verified layout.
Check the detached profile, signer count, algorithms and signed attributes, and match the
embedded leaf with the certificate version in the authorized receipt. An independent
verification harness uses `openssl cms -verify -binary -inform DER -content <covered-bytes>`
with the detached DER input and `-noverify` when checking cryptographic integrity alone.
Keep all file paths private and discard verified content output. Keep content, attribute and
signature checks enabled. Compare the full-file hash and certificate of completion when
available. In sealed mode, use the constrained client PDF profile parser and PKI.js for
local checking. The independent Python and OpenSSL path is for an exported file opened by
an authorized receiver or a synthetic offline test. [CMS verification options](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man1/openssl-cms.pod.in) · [PDF reader](https://github.com/MatthiasValvekens/pyHanko/blob/v0.38.2/pkgs/pyhanko/src/pyhanko/pdf_utils/reader.py)

Report integrity, whole-file receipt match and certificate trust separately. Trust requires a
locally configured root or explicit out-of-band leaf pin, compatible key usage and policy,
validity at the evaluated time and applicable revocation evidence. For chain verification,
provide the approved roots and intermediates explicitly, disable system trust when testing and
keep fetching disabled. Never infer trust from a chain or root bundled in the file. A
self-signed certificate ordinarily has unknown trust. A known revocation, expired certificate
or unsuitable key policy fails the corresponding trust check. Missing revocation evidence
under an offline policy yields an undetermined result. The application audit time and CMS
signing time do not establish a trusted external timestamp. This profile makes no long-term
validation or qualification claim.

## Deployment and certificate replacement

Configure a dedicated document-seal certificate using worker-only secret configuration. The
default setup generates a local self-signed certificate with a non-CA RSA key of at least
3,072 bits and digital-signature usage. A deployment owner can substitute a PKCS#12 bundle
with the matching private key, leaf and intermediates. Use OpenSSL `req -x509` and
`pkcs12 -export` for setup and pyHanko `SimpleSigner.load_pkcs12_data` in the restricted
certificate adapter. Validate the input size, private key match, algorithm, key usage,
validity, selected chain and CMS size before activation. Read secret material from the
deployment secret boundary in a dedicated short-lived process or secret provider. Expose no
private key to PDF tools, Vercel, browsers, Supabase, CLI arguments, URLs or logs.

Require an authorized owner action to activate a replacement. Record its public fingerprint,
version and trust-relevant public metadata. Commit certificate selection to a finalization
attempt and never silently fall back to another key. Retain historical public certificates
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
| Certificate and output | Exercise self-signed integrity with unknown default trust, explicit leaf pin, a separate approved chain, wrong trust root, mismatch on import, rotation during a job, wrong key usage, expiry and simulated revocation evidence. Open a real exported static PDF and verify current-file coverage with pyHanko and the detached CMS with OpenSSL. Confirm the browser independently reaches the same integrity status on valid exports. |
| Tampering | Modify a covered page or field, the CMS bytes, padding and range offsets. Reject a second unsigned revision, truncation, appended payload, omission or reordering in a multi-document export and substitution of a seal from another document. Test a valid earlier signature after an incremental update and require current-file rejection. Alter an audit event and require chain validation to fail. |
| Sealed access and finalization | Complete a sealed export in isolated Chromium against local Supabase with disposable certificates and authenticated synthetic signers. Prove the database plus master key cannot decrypt it. Capture only fixed privacy assertions that the parser frame makes no requests and the server receives ciphertext and scoped commitments instead of PDF, values or keys. Deny wrong-company, wrong-purpose, stale, replayed or missing evidence, swapped document hashes, altered recipients, post-approval edits and arbitrary digest submissions. Test a shared two-PDF set where both signers have both document grants and each has fields on a separate PDF. Deny two PDFs with disjoint document grants before ciphertext upload, invitations or passphrase sharing. Revoke or narrow one grant after approval and after confirmation in separate cases. Deny candidate or final artifact release and retry delivery, and prevent any pending completion. Test concurrent issuance, abort halfway through multiple documents, retry and ciphertext tampering. Require no partial publication and local verification failure on an unrelated artifact. |
| Runtime compatibility | Repeat the offline fixtures in Node 24 on Linux x86-64 and arm64 with the intended worker image, and in the pinned Chromium and supported browser builds on a secure origin. Exercise worker asset loading, the output parser, bounded resources, the certificate chain and setup, CSP and lifecycle cleanup. In the packaged browser build, run a valid PDF with the worker asset available as a positive control. Then force native worker startup to fail in a fresh frame while the local module remains available to the fake-worker path. Require the fixed `processing_unavailable` failure, no PDF bytes passed to PDF.js, no same-thread parsing or rendering and no candidate output. Run a pinned image with network disabled for the PDF lane. The existing Ubuntu hosted workflow checks project health and its current database/browser paths. Future PDF-specific fixtures must be provisioned and exercised separately. |

Run frozen install, lint, typecheck, unit tests and offline evals through the current workflow
for this documentation change. When implementing the feature, run the matrix and the isolated
database and browser suites for changes to authority, workflow or UI before enabling either
signing path.
