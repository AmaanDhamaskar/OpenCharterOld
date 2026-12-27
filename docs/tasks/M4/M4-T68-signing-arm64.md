# M4-T68 Run the signing and verification checks on native Linux arm64

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T68-signing-arm64 |
| Base | milestone/M4 |
| Depends on | T67, T63, T46 |
| Requirements | SIG-5, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Provide actual arm64 qualification evidence for both independent release runtimes and their existing CI fixtures.

## Scope

Only the signing and PDFBox jobs in .github/workflows/verify.yml, a separate read-only workflow beside it for those same jobs on native arm64 if needed to limit milestone push triggers, scripts/signing/ checks where an architecture assumption requires it, docs/signing-runtime.md and docs/signing-pdfbox.md. No new private material, altered pins, production packaging, paid runners, emulation or removal of existing gates.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Confirm the official native Ubuntu arm64 standard runner availability for this public repository and JDK tool locations. Exercise the existing qualification commands on native arm64, preserving separate keyless and signer jobs, read-only permissions, nonpersistent checkout and the existing x86-64 jobs and check names. Keep the workflow maintainable and avoid running additional architecture jobs on documentation-only milestone pushes.
- [ ] Require a precise match between requested and observed architecture, test both architectures on this PR with the same versions and failure checks. If native runners are unavailable report the specific limitation. Do not claim coverage from mocks. Keep the offline deployment image and actual isolation qualification distinct.
- [ ] Clarify that the T67 failure controls require curl and libcurl 8.4.0 or later even after a local archive build, and Python 3.8 or later. Document the repeatable workflow, tools and architecture evidence, including any platform-specific prerequisites and remaining release restrictions.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Qualify the pinned native tools on a second host architecture after the reader integration.

- todo — Include the local-archive prerequisites from T67 and verify both native architectures.

- in_progress — Exercise the signing and PDFBox suites on native arm64 in addition to x86-64. Keep each existing required check on all PRs.

- in_progress — Check both native architectures. A separate arm64 qualification workflow may handle the path filters.

- in_review — PR #476 at 537ce0b. Hosted run 52122109234 passed. Independent review assigned. Rerun the workspace and native signing and PDFBox checks on both architectures.

- in_review — APPROVE. Hosted run 52122109234 passed. Round 1 approved. Native x86-64 and arm64 signing and keyless verification passed. One x86-64 PDFBox download failed before a successful retry. Deployment images still need separate qualification.

- done — PR #476 squash-merged at b7860cd. Round 1 approved. Native x86-64 and arm64 signing and keyless verification passed. One x86-64 PDFBox download failed before a successful retry. Deployment images still need separate qualification.
