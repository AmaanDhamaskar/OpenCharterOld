# M4-T63 Check exact authored PDF bytes in both readers

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T63-pdfbox-writer-agreement |
| Base | milestone/M4 |
| Depends on | T62, T58 |
| Requirements | SIG-5, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Make reader agreement on real blank candidates and test-filled files a continuous check of the authoring profile.

## Scope

Synthetic integration harness only in scripts/signing/ with focused fixtures under packages/signing/src/pdf/, PDFBox qualification workflow steps and docs/signing-pdfbox-coverage.md. Use the checked Node writer entry, T62 and the pinned runtime. No private key access, authentication claims or production code.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Create actual one- and multi-page T54 candidates including an image and a marker inside an unrelated stream. Use T58 and synthetic T19 tokens to complete separate copies. Compare the exact T40 results with T62 through private pipes on the unmodified output from each step. Require complete agreement for each candidate and filled file.
- [ ] Require rejection of wrong measured facts, stale candidate evidence, changed bytes, corrupted token spelling, extra revisions, second signature and truncation by the combined gate. Assert that reader agreement alone never claims CMS verification, signer identity or certificate trust.
- [ ] Run the qualification in CI with frozen dependencies, checked tools, bounded work, no input in diagnostics or artifacts and cleanup on failure. Document the repeatable command, tested platform and later need for real CMS and sandbox qualification.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check T54 and T58 exact outputs with T40 and T62 on the same run.

- in_progress — Check T54 and T58 output against the independent PDFBox reader and T40 in the pinned qualification job.

- in_review — PR #458 at 011ea09. Hosted run 52079108938 passed. Independent review assigned. Check the exact writer output in both readers, seven negative controls, test confinement and cleanup.

- in_review — APPROVE. Hosted run 52079108938 passed. Round 1 approved. Both readers agreed on four exact files and rejected seven controls. T81 covers real CMS and receipt matching.

- done — PR #458 squash-merged at d0d5e49. Round 1 approved. Both readers agreed on four exact files and rejected seven controls. T81 covers real CMS and receipt matching.
