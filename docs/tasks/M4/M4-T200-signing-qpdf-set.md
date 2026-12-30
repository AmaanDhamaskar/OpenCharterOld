# M4-T200 Check an ordered set through the complete native inspector

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T200-signing-qpdf-set |
| Base | milestone/M4 |
| Depends on | T61, T94, T99, T131, T138, T139, T149, T164, T165, T169, T170, T171, T178 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Bind all the native checks to a single ordered, bounded standard document set inside the isolated inspector.

## Scope

Private C++17 in apps/worker/src/signing/pdf_qpdf_native_* with scripts/signing/pdf_qpdf_native_* and docs/signing-inspector-release.md. Existing synthetic qualification sandbox only. No user files, staging, CLI paths, dependency changes or renderer changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Drive the existing T164 through T171 pipeline including T178 on one document at a time. Take independent immutable ordinal, count, size and source digest expectations, T94 frame and T149 projection. Verify the full ordered set, with no skipped, extra, replayed or concurrent slot. Debit every existing aggregate balance, including syntax and projection, across slot boundaries. Keep only one slot in native custody. Never expose a prefix success.
- [ ] Check deadline and cancellation throughout the bounded job. On any denial, discard partial results and prevent further use. Finish once only with all expected slots and exact end of input. Provide a minimal private result bound to the original trusted job. Preserve T82 and every existing denial. Document the exact descriptor, baseline equivalence and deployment work still needed.
- [ ] Run real T61 through T94 and T139 through T149 synthetic controls on both native lanes with the full set. Test wrong order, changed source, late warning or failure, aggregate exhaustion, early or extra slots and cancellation. No raw diagnostics or artifact uploads.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Integrate the native checks before external descriptor and deployment qualification.

- in_progress — Check the complete ordered set through the native qpdf inspector on both architectures. Keep staging closed.

- in_review — PR #592 at 842a34a. Hosted run 52639781649 passed. Independent review assigned. Verify full ordered set, cancellation, aggregate limits and end of input on both architectures.

- in_review — APPROVE. Round 1 on PR #592. Round 1 approved. Both native lanes check the complete synthetic ordered set and all aggregate limits. T82 staging stays closed.

- done — PR #592 squash-merged at effbbc6. Round 1 approved. Both native lanes check the complete synthetic ordered set and all aggregate limits. T82 staging stays closed.
