# M4-T82 Qualify a patched inspector dependency set before processing user PDFs

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T82-inspector-dependency-update |
| Base | milestone/M4 |
| Depends on | T73, T74 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Resolve the Pillow advisory recorded during T73 and verify the exact artifacts used by the Linux inspector before deployment.

## Scope

T73 inspector lock, private synthetic qualification and T74 runtime recipe under scripts/signing/, .github/workflows/pdf-inspector.yml, docs/signing-inspector.md and proposed decision 0055. No downloads of user data, production access, deployment, image publication or untrusted inputs.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Recheck the official upstream advisory GHSA-rr9w-vmjp-9cg9, current stable releases and distribution security records. Adopt an upstream fixed release or an officially patched compatible build using reproducible pins, exact hashes and trusted provenance for both Linux architectures. Check the full transitive and bundled component list and document any unresolved release gates. If a fix is still unavailable, record the specific blocker, keep user inputs disabled and continue synthetic qualification independently.
- [ ] Verify the actual installed versions, coverage of the published remediation, runtime origins, exact offline dependencies and the existing clean and denial controls on native x86-64 and arm64. Test rejection of the unpatched dependency for the release build. Keep the process and download bounds and all existing workflow checks. No vulnerability reproduction is needed.
- [ ] Exclude the two unlicensed lxml extraction stylesheets from all distributed layers absent documented permission. Check the separate ISO/IEC schema and skeleton notices. Reconcile any licence and source changes, including GPL and LGPL exceptions or relinking duties and native notices. Document the exact qualification evidence and the distinction between these checks and the complete deployment sandbox tests.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Release gate for the Pillow ImageMath advisory identified during T73. Only synthetic checks until a patched runtime is qualified.

- todo — Carry forward both lxml exclusions and the separate ISO/IEC notice before redistribution.

- in_progress — Verify the official Pillow remediation and the offline runtime inventory on both architectures. Maintain the synthetic-only boundary.

- in_progress — PR #492 at fd71175. No fixed Pillow release as of 2026-12-27. Both native checks rejected release staging. Continue synthetic tests and recheck before service integration.

- in_review — PR #492 at fd71175. Hosted run 52172281171 passed. Independent review assigned. Both native checks reject the affected lock. Review the fallback and the separate synthetic qualifications.

- in_review — APPROVE. Hosted run 52172281171 passed. Round 1 approved for synthetic inputs. Both native runtimes reject release staging. No fixed Pillow build was available. Keep the release gate in force.

- done — PR #492 squash-merged at 3b344f9. Round 1 approved for synthetic inputs. Both native runtimes reject release staging. No fixed Pillow build was available. Keep the release gate in force.
