# M4-T86 Specify readable static field appearances and visibility checks

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T86-pdf-mark-profile |
| Base | milestone/M4 |
| Depends on | T14, T17, T48, T53, T85, T92 |
| Requirements | SIG-1, SIG-3, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Choose a reproducible mark profile and measurable verification rules for standard and sealed signing.

## Scope

Documentation only. Proposed decision 0057 and docs/signing-marks.md. Reconcile docs/signing-fields.md, docs/signing-placement.md, docs/signing-pdf.md, T85 exact geometry and T92 browser isolation. Account for the live draft mark preview before individual signing, the assembler's complete set, independent verification by each signer and authenticated export. No new dependencies, code, changes to plan or value validation or licence text copied from memory.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Choose a practical fixed font and drawing method with reproducible glyphs on Poppler and the restricted PDF.js renderer. Check upstream versions, licences, embedding, redistribution and attribution. Give precise encoding, supported characters, metric, padding, fit, contrast and minimum readability rules. Reject unrepresentable inputs before confirmation, with no substitution, truncation or reformatting. Cover all five field kinds including unchecked boxes.
- [ ] Define evidence that a planned field does not erase or conceal underlying terms, the preview matches the mark, clipping is exact, and the final raster shows the expected glyphs and strokes. Explain what is compared against the exact normalized background and how to verify the same output in sealed mode without trusting an assembler. Keep raw private submissions separate. Cover ordering, retries and cumulative budgets.
- [ ] Give synthetic passing and denial examples and a qualification matrix on the actual runtimes, including cropped and rotated pages, low contrast, clipping, unsupported glyphs, altered backgrounds, invisible marks and long values. Check links and identify subsequent implementation tasks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Fix the font, placement and visibility policy before drawing real marks.

- todo — Align the mark profile with the measured T85 clips and the T92 preview and confirmation jobs.

- in_progress — Choose a reproducible readable mark profile with T85 exact clips and T92 preview and confirmation checks.

- in_review — PR #505 at 9f716bb. Hosted run 52209705462 passed. Independent review assigned. Review static field appearances and independent pixel evidence. Inspector and CMS checks passed on both architectures.

- in_review — APPROVE. Hosted run 52209705462 passed. Round 1 approved. Verified the 189 permitted glyphs, notice requirements and exact mark geometry. Integrate with T130 and T131 before release.

- done — PR #505 squash-merged at efb46e7. Round 1 approved. Verified the 189 permitted glyphs, notice requirements and exact mark geometry. Integrate with T130 and T131 before release.
