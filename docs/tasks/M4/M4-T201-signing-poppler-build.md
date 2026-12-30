# M4-T201 Qualify a reproducible Poppler source build for the private renderer

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T201-signing-poppler-build |
| Base | milestone/M4 |
| Depends on | T74, T82, T114, T128, T186, T187 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Establish the pinned Poppler build and floating-point settings needed to implement T114 allocation and draw checks.

## Scope

Synthetic build scripts under scripts/signing/pdf_poppler_native_* and docs/signing-poppler-probe.md. Use the T187 harness. A bounded additional job in .github/workflows/pdf-inspector.yml using existing pinned actions is allowed if necessary. Keep existing checks and gates. No service activation, user files, publication, checked-in upstream code or changes to existing release pins.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the exact T114 signed source record, source archives and Debian patch series. Authenticate archives and packages before use. Run compilation in a bounded isolated offline environment with pinned inputs and deterministic configuration on both native architectures. Establish the actual compilation flags of page planning, Gfx and Splash code, with no unsafe reassociation, excess precision or unintended contraction. Verify the exact loaded library comes from this build.
- [ ] Retain existing T187 packaged controls. Exercise the same synthetic geometry and bitmap controls against the new build, report fixed outcomes only and document differences. Deny unverified inputs and unqualified linkage. Keep T82 staging closed. Include source, toolchain and runtime licences and identify required corresponding source and notices before distribution.
- [ ] Show both native builds and the existing checks pass on hosted runners. Document the remaining initial and resize allocation hooks, shared plan and visible clip requirements. Keep allocation observation in synthetic tests only.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Establish a qualified build before introducing allocation checks into the renderer.

- in_progress — Build the pinned Poppler source in the isolated native harness on both architectures. Verify the exact loaded library and preserve T187 controls.

- in_review — PR #595 at 034442a. Hosted run 52650244776 passed. Independent review assigned. Check build reproducibility, source pins, actual flags, runtime linkage and arm64 direct dependency differences.

- in_review — APPROVE. Round 1 on PR #595. Round 1 approved. Both clean builds match on each architecture. The arm64 direct links differ with identical resolved dependencies outside the rebuilt core.

- done — PR #595 squash-merged at d121a7a. Round 1 approved. Both clean builds match on each architecture. The arm64 direct links differ with identical resolved dependencies outside the rebuilt core.
