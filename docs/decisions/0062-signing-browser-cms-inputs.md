# 0062 Qualify the PKI.js browser CMS inputs

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T91 review](../reviews/tasks/M4-T91.md) |
| Proposed by | M4-T91 executor |
| Task | [M4-T91](../tasks/M4/M4-T91-pdf-browser-cms-tools.md) |

## Context

[ADR 0028](0028-signing-pdf-tools.md) calls for local verification of the T37 detached
CMS seal for authenticated exports. PKI.js offers a general CMS verifier. The export
needs a bounded DER input contract, the historical leaf and the exact issuance evidence.

## Decision

Pin `pkijs@4.0.1` and its explicitly imported `asn1js@4.1.0` peer as signing
development dependencies. As of 2026-12-27, the stable GitHub release for the ADR's
`pkijs@4.1.0` existed, while its exact registry record returned 404 and npm's
latest stable version was `4.0.1`. The selected version provides the ESM
`ContentInfo`, `SignedData` and `CryptoEngine` interfaces and meets the workspace's
licence, age and engine requirements. The [qualification guide](../signing-browser-cms.md)
records the release provenance, component closure and required application checks.

## Consequences

Production activation requires the packaged Chromium tests with the bounded T37 DER
profile, the historical certificate pin and the T81 receipt controls. Use Web Crypto
in the isolated browser context with local ESM modules. Return offline trust separately
from the CMS integrity, issuance and whole-file results. Preserve the BSD-3-Clause and
MIT notices and exact sources for distributions.
