# M4-T48 Normalize clipped and rotated pages before rendering

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T48-pdf-page-geometry |
| Base | milestone/M4 |
| Depends on | T14, T29, T47 |
| Requirements | SIG-1, SIG-5, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Supply identical visible page dimensions and transforms for standard and sealed document review.

## Scope

Internal platform-neutral modules in packages/signing/src/pdf/ and focused tests. Follow decision 0028 and docs/signing-pdf.md. Keep parsing confined to isolated jobs when integrated. No package exports, new dependencies, secrets, network, process launcher, UI or production wiring. Use bounded synthetic inputs, fixed failures and no content diagnostics. Only page geometry and tests, docs/signing-pdf-geometry.md and proposed decision 0043 for the raster scale, rounding and cumulative work policy. Consume the validated T47 page tree and T29 limits. Leave drawing and field rendering to later tasks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Resolve actual box coordinates under a documented bounded numeric policy. Normalize the intersection of the crop and media boxes, origin offsets and rotations by multiples of 90 degrees. Reject invalid or empty boxes, unsupported geometry and unsafe precision. Produce deterministic point and integer pixel geometry with a documented mapping between the original and upright reviewed page.
- [ ] Check predicted dimensions with T29 before allocation. Cap cumulative render work per document and ordered set. Provide an exact comparison against independent renderer dimensions and orientation that fails on disagreement. Document the relationship to T14 placements, actual rasterizer qualification and the later fit and visibility checks.
- [ ] Test all four rotations, inherited values and overrides, cropped and offset rectangles, corner mappings, fractional edges, dimension and cumulative ceilings, overflow and parser disagreements using synthetic documents.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Bind upright review dimensions to real page boxes.

- in_progress — Use T47 pages and T29 limits to normalize upright geometry, with decision 0043 covering scale, rounding and cumulative work.

- in_review — PR #448 at 9581d89. Hosted run 52058040913 passed. Independent review assigned. Check proposed decision 0043, exact geometry, inherited boxes, all rotations and cumulative pixel limits.

- in_review — APPROVE. Hosted run 52058040913 passed. Round 1 approved. Clip before rotating at 144 DPI. Limit work to 128 million pixels per document and 256 million per set.

- done — PR #448 squash-merged at bd66caf. Round 1 approved. Clip before rotating at 144 DPI. Limit work to 128 million pixels per document and 256 million per set.
