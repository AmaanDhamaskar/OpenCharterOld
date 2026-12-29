# M4-T187 Qualify the pinned Poppler interfaces for preallocation and draw checks

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T187-poppler-native-probe |
| Base | milestone/M4 |
| Depends on | T74, T76, T114, T138, T182 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Demonstrate the T114 plan and draw mechanism with the pinned Poppler build on x86-64 and arm64. Establish what can be observed before a bitmap exists.

## Scope

Synthetic qualification only under scripts/signing/ with .github/workflows/pdf-inspector.yml and docs/signing-poppler-probe.md. Reuse pinned signed Debian package inputs, both native CI jobs and the offline T138 sandbox. No application calls, affected wheelhouse, user files, production staging or distribution. Keep OpenCharter source AGPL-3.0-or-later, respect the T114 GPLv3 process boundary and document unusual licences.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Verify matching Poppler private headers, libraries, toolchain and package provenance before building a small isolated probe. Check the real loader and library identities, Splash binary64 and floating point profile. Document licence and corresponding source obligations for the actual inputs. Fail closed on version or linkage mismatch. Keep the runtime offline with fixed inputs and bounded diagnostics.
- [ ] Use a small synthetic PDF to observe actual page references and selected boxes, and establish where the same slice, matrix, crop and allocation decisions are available before and during draw. Show how to detect the initial bitmap allocation and allocation failure even for a requested 1 by 1 image. Establish which facts require a change to the utility or a pinned source build if the installed interfaces are insufficient. Do not treat a matching image size or a recomputed plan as proof of the live state.
- [ ] Exercise positive and denial controls for the probe on both native jobs, including a changed expectation and no allocation on a denied plan. Confirm both workflow triggers include the probe. Record which observations were measured and which remain unqualified. Keep release denied and existing T74, T76 and T82 controls intact.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Prove access to live renderer decisions before implementing the T114 utility.

- in_progress — Check pinned Poppler binary64, page planning and allocation observability in both native jobs.

- in_review — PR #575 at 185dbb3. Hosted run 52532034920 passed. Independent review assigned. Check native page plan, allocation and linkage controls. Inspector 52532034767 and CMS 52532034810 passed.

- in_review — APPROVE. Round 1 on PR #575. Round 1 approved. Both Inspector jobs passed. Reviewer reran arm64 and workspace and verified x86-64 after automatic review denied its duplicate run.

- done — PR #575 squash-merged at a7fe6d0. Round 1 approved. Both Inspector jobs passed. Reviewer reran arm64 and workspace and verified x86-64 after automatic review denied its duplicate run.
