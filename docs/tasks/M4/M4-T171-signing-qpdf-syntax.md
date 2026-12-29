# M4-T171 Qualify bounded native page syntax against the independent inspector

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T171-signing-qpdf-syntax |
| Base | milestone/M4 |
| Depends on | T60, T61, T75, T131, T164, T165, T169, T170 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Execute step 8 of the inspector agreement on each exact frame and require the complete native checks before any positive result.

## Scope

Private C++17 under apps/worker/src/signing/pdf_qpdf_native_* with scripts/signing/pdf_qpdf_native_* and the T138 sandbox. Include implementation paths in both triggers of .github/workflows/pdf-inspector.yml and update docs/signing-inspector-release.md. Synthetic inputs only. No new dependencies, production listener, PDF release, new command line paths or change to T82 staging denials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Call the pinned public parseContents API only after all structural, role, identity, stream and repeated-work checks. Preserve T60 and T61 checks. Bound joined bytes including separators, second decoding, heap, callbacks, operators and cumulative work before parsing or retaining values. Check cancellation and warnings at each stage. Require helper and original facts to agree after use. Keep any native success private and provisional.
- [ ] Compare the positive profile and warning coverage with the existing T75 pikepdf syntax and qpdf suppress-recovery CLI checks on identical synthetic bytes. Account explicitly for each additional check made by those tools. Record remaining differences in the release plan and keep release denied if equivalence is incomplete. Keep the T73 wheelhouse and all synthetic comparison tools outside the release runtime.
- [ ] Test ordered multi-stream pages, empty pages, repeated work, tokens at boundaries, syntax disagreement, late lazy warnings, cancellation, resource exhaustion, failure of a later slot and complete cleanup. Require data-free failures from native, helper and differential tests. Use only bounded synthetic data in the T138 sandbox with fixed private diagnostics. Exercise the actual T61 to T94 and T139 to T164 pipeline on x86-64 and arm64. Keep the existing T75 baseline and T82 release denials. Document remaining gates and keep staging disabled.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Finish native syntax qualification and document coverage before release integration.

- in_progress — Compare native content parsing and warnings against the established synthetic baseline on both targets.

- in_review — PR #573 at 27de1c5. Hosted run 52517908222 passed. Independent review assigned. Workspace passed after a closure-proposal test retry. Inspector 52517908329 and CMS 52517908336 passed.

- in_review — APPROVE. Round 1 on PR #573. Round 1 approved. Both native targets passed syntax qualification. Full warning equivalence and staging remain gated.

- done — PR #573 squash-merged at 35e5c29. Round 1 approved. Both native targets passed syntax qualification. Full warning equivalence and staging remain gated.
