# 0071 Bind seal qualification to the exact inspected credential

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-28 |
| Decided by | Orchestrator after [M4-T108 review](../reviews/tasks/M4-T108.md) |
| Proposed by | M4-T108 executor |
| Task | [M4-T108](../tasks/M4/M4-T108-seal-qualification-evidence.md) |
| Related | [0046 Certificate activation](0046-certificate-activation.md) and [0070 Owner decision encoding](0070-owner-decision-encoding.md) |

## Context

The owner confirms one independently qualified signing credential. To detect a substitution
under the same leaf pin, the issuer must compare the exact protected bundle and ordered public
set and recheck current suitability under the qualified runtime and policy.

## Decision

Build one bounded [binary report](../signing-qualification-report.md) from the same inspected
snapshot that passes exact pin, ordered path and lifetime CMS capacity policy. Embed the
T103 leaf-to-root certificate set frame. Use OpenSSL SHA-256 for the exact bundle, set,
leaf, report, canonical public-key and profile commitments. Derive RSA SPKI solely from the
qualified public modulus and exponent using the pinned OpenSSL encoder.

Retain the original report and digest in authenticated owner-controlled custody. Before
private-key consistency checks or signing, match the imported staged leaf, certificate
set and canonical key identity to the reserved candidate. Qualify the same imported
snapshot and record the fresh clock evidence for locked acceptance. The owner commitment
stays bound to the original report bytes and evaluation time.

## Consequences

The protected report can be independently re-encoded and compared. Key identity survives
certificate reissuance. Qualification releases bounded evidence for the control path while
document issuance still requires its own approval, admission and exact operation profile.
The existing pinned runtime and licence apply without additional dependencies or settings.
