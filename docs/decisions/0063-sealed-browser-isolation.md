# 0063 Isolate sealed PDF work from the signing page

| Field | Value |
| --- | --- |
| Status | proposed |
| Date | 2026-12-27 |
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
The opaque frame starts native parser and renderer workers from its own blobs
containing checked, bundled local bytes. Require T90's patched
PDF.js 6.5.438 adapter and both startup acknowledgements, renderer graphics
acknowledgement for each page, and an independent validator with T91's
PKI.js 4.0.1 and ASN1.js 4.1.0 where CMS verification is needed.
Reuse T61's bounded static admission and the existing artifact and issuance
profiles. The browser-facing issuer transport and receipt authentication stay
in the parent.

Use the [closed versioned protocol](../signing-browser-isolation.md#version-1-message-contract)
and bounded job lifecycle. Only the parent can map an exact review, ordered
slot set and current approvals to permitted display or release. Pass the
authorized PDF bytes and approved display material through its per-job port.
Keep passphrases and keys, session authority, private field values and openings
in the trusted parent. Keep the synthetic qualification matrix tied to the
pinned browser, production build and actual ingress/broker topology.

## Consequences

The initial profile requires packaged support for credentialless iframe
navigation, opaque-origin blob workers, Web Crypto and worker graphics.
Unsupported browsers, failed readiness, crossed results and any policy or
budget failure abort the job. Release remains gated on the
[packaged browser matrix](../signing-browser-isolation.md#packaged-qualification-and-implementation-order)
and operator deployment qualification. T92 adds two design documents.
The implementation needs a versioned static route, reviewed assets and
redistribution notices under the existing dependency decisions.

## Alternatives considered

- A local `srcdoc` or parent-created blob frame inherits the parent CSP.
  The current Next policy grants neither blob workers nor a dedicated
  frame script and port identity. The HTTP response supplies its own
  frame policy without changing the current Next document or shell.
- A frame using `allow-same-origin` on the canonical origin retains access
  to the application's origin and falls outside the credential boundary.
- Stock PDF.js can proceed through the supplied parser port without an
  affirmative ready proof and can fall back to frame drawing when renderer
  graphics initialization fails. The sealed build requires its patched
  worker paths throughout.
