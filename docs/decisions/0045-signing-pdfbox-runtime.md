# 0045 Independent PDFBox qualification runtime

| Field       | Value                                          |
| ----------- | ---------------------------------------------- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T57 review](../reviews/tasks/M4-T57.md) |
| Proposed by | M4-T57 executor                                |
| Task        | [M4-T57](../tasks/M4/M4-T57-pdfbox-runtime.md) |

## Context

The independent export path described in [ADR 0028](0028-signing-pdf-tools.md)
requires an exact, keyless PDFBox runtime. Its deployment will need to
verify the finished PDF and coverage before the separate CMS check.

## Decision

Use the published Apache PDFBox, PDFBox IO and FontBox 3.0.7 JARs with Commons
Logging 1.3.5. Pin SHA-256 over each exact JAR and carry forward both ADR 0028
Temurin HotSpot 21.0.13.1+2 Linux glibc JRE pins. Verify the downloads before
opening them. Check the JAR coordinates and notices and require a smoke
process that loads each component from its expected file.

Keep qualification in the dedicated read-only GitHub Actions job. A
disposable install, synthetic document, controlled classpath and limited
subprocess environment let that job qualify the runtime independently of
OpenSSL issuer setup. The job uses an installed host compiler for the probe
and executes the probe with the pinned JRE.

## Consequences

No workspace dependencies are added. Re-qualify all artifacts and review their
licences and bundled notices when updating a pin. Keep the Apache notices and
Temurin legal tree when packaging the runtime. See the
[qualification and licence record](../signing-pdfbox.md).

Hosted Ubuntu x86-64 qualifies the test path. Native arm64, the deployment
image and its offline and read-only isolation remain release gates. Signature
coverage, CMS verification and comparison of the exact authored output require
the subsequent verifier tasks.
