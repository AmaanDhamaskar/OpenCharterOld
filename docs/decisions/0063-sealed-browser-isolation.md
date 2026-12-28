# 0063 Isolate sealed PDF work from the signing page

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-28 |
| Decided by | Orchestrator after [M4-T92 review](../reviews/tasks/M4-T92.md) |
| Proposed by | M4-T92 executor |
| Task | [M4-T92](../tasks/M4/M4-T92-sealed-browser-isolation.md) |

## Context

[ADR 0028](0028-signing-pdf-tools.md) requires a native parser and renderer for
sealed PDFs and keyless offline verification of completed exports.
[ADR 0033](0033-sealed-finalization.md) gives verified signers a common document
set while restricting private field openings and staged issuer results.
[ADR 0072](0072-signing-deployment.md) keeps member and guest transport on the
canonical origin and its private broker. The authenticated page therefore
needs to retain browser keys and the exact approval and release context while
running PDF processing in a different execution context.

## Decision

Use a dedicated top-level signing page served by the same-origin broker.
Load one credentialless HTTPS iframe with a sandboxed opaque origin and an
immutable frame response whose script policy permits its hashed coordinator.
The opaque frame starts native classic parser and renderer workers from its own
blobs containing checked, bundled local bytes. Require T90's patched
PDF.js 6.5.438 adapter and both startup acknowledgements, renderer graphics
acknowledgement for each page, and an independent validator with T91's
PKI.js 4.0.1 and ASN1.js 4.1.0 where CMS verification is needed. Keep CMS
parsing in the validator and use the secure frame's bounded native verification
interface. Reuse T61's bounded static admission and the existing artifact and issuance
profiles. The browser-facing issuer transport and receipt authentication stay
in the parent.

Use the [closed versioned protocol](../signing-browser-isolation.md#version-1-message-contract)
and bounded job lifecycle. Normalize against an authorized draft with a pending
review identity. Freeze its exact normalized ciphertext as part of the immutable
review, then reopen that authenticated rendition for the verified guest. Require
a separate preview job for the guest's completed fields on those exact PDFs.
Bind the job to the committed review, live session, verified assignment, ordered
rendition versions and current draft version. Use the native renderer to check
glyphs, fit, clipping and readable pixels. Enable the separate individual signature
confirmation only after the checked pages and accessible draft values are shown.
Any field edit clears the display and requires a fresh checked preview. Pass
authorized PDF bytes and approved display material through the per-job port.
Keep passphrases and keys, session authority, private field values and openings
in the trusted parent. Enable separate candidate confirmation and administrator
sealing authorization only after the exact set is validated and displayed under
committed view authorizations in the current attempt. Assemble from the staged
issuer evidence and measure a new whole-file hash for publication. Verify exports
against both the issuer evidence and the committed publication hash.

## Consequences

The [synthetic pinned-Chromium job](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52194969078/job/161403186209) verified the
credentialless opaque HTTPS frame, native classic blob workers, frame Web
Crypto and worker graphics together. Separate diagnostics recorded failed module
startup in both variants and unavailable SubtleCrypto in the worker pair. The
pass conditions use classic workers and frame Web Crypto. Use the checked
classic bundle profile for every job. Unsupported browsers, failed readiness, crossed results and any
policy or budget failure abort the job. Release remains gated on the
[packaged browser matrix](../signing-browser-isolation.md#packaged-qualification-and-implementation-order)
and operator deployment qualification. T92 adds two design documents.
The implementation needs a versioned static route, reviewed assets and
redistribution notices under the existing dependency decisions.

## Alternatives considered

- A local `srcdoc` or parent-created blob frame inherits the parent CSP.
  The current Next policy does not define a dedicated frame script and
  worker policy. The HTTP response supplies both without changing the
  current Next document or shell.
- A frame using `allow-same-origin` on the canonical origin retains access
  to the application's origin and falls outside the credential boundary.
- Stock PDF.js can proceed through the supplied parser port without an
  affirmative ready proof and can fall back to frame drawing when renderer
  graphics initialization fails. The sealed build requires its patched
  worker paths throughout.
