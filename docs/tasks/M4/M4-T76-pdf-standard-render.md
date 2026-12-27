# M4-T76 Rasterize the admitted source one checked page at a time

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T76-pdf-standard-render |
| Base | milestone/M4 |
| Depends on | T75 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Convert the exact standard source to opaque RGB pages that match the approved page order and geometry.

## Scope

Only the internal apps/worker/src/signing/ renderer, scripts/signing/ checks, T73 workflow and docs/signing-renderer.md. Use the T74 runtime. No production launcher, uploads, PDF writing, UI, new formats or arbitrary executables.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require T75 on the same snapshot before invoking the fixed pdftoppm executable. Render only an in-range checked page, with crop, rotation, resolution, font selection and opaque background matching T48. Use private input and output with no shell or caller-controlled arguments. Bound and strictly parse the raster header and exact RGB bytes against the checked geometry and residual limits before allocation. Never resize to hide disagreement.
- [ ] Reject warnings, extra or missing pixels, unexpected output, child failure, cancellation and timeouts. Preserve cleanup and coarse failures. Document the required caller that discards all earlier output on later failure and enforces the cumulative deadline and envelope budgets.
- [ ] Exercise actual offline output for static text, opaque image, blank, fractional crop, translated origin, four rotations and ordered pages. Assert pixel markers and dimensions and test malformed, over-limit and contradictory output, including diagnostics and cancellation. Check failures never expose content.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Turn admitted pages into bounded, independently checked RGB output.

- in_progress — Rasterize only the exact T75-checked synthetic source one page at a time. Require T48 agreement and strict diagnostics in both native jobs.

- in_review — PR #489 at d4c26aa. Hosted run 52167709086 passed. Independent review assigned. Inspector 52167709032 and CMS receipt 52167709022 passed. T114 tracks the remaining ADR 0043 deployment prerequisite.

- in_review — APPROVE. Hosted run 52167709086 passed. Round 1 approved. Both native Inspector reruns passed. Synthetic only pending T82 and independent Poppler page evidence under T114.

- done — PR #489 squash-merged at 2b3c3da. Round 1 approved. Both native Inspector reruns passed. Synthetic only pending T82 and independent Poppler page evidence under T114.
