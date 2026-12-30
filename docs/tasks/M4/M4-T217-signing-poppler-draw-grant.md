# M4-T217 Carry an approved synthetic plan into a single native draw job

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T217-signing-poppler-draw-grant |
| Base | milestone/M4 |
| Depends on | T61, T74, T94, T114, T127, T128, T186, T187, T200, T209, T210 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Hand the actual complete T186 result back to the private native caller with the exact ordered inputs, before drawing. Exercise the path with a colored synthetic source set.

## Scope

Use apps/worker/src/signing/pdf_poppler_native_*, scripts/signing/pdf_poppler_native_*, scripts/signing/pdf_renderer_poppler_* and docs/signing-poppler-probe.md. Keep the existing packaged and source checks and T210 allocation denials on both CPU architectures. Allow a separate bounded matrix profile in .github/workflows/pdf-inspector.yml with the same pins, read-only permissions, isolation and no persisted credentials. No new dependencies, public exports, staging approval, production use, artifact uploads or real data.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use a separate pinned set of synthetic fixtures suitable for T211 with distinctive colored corners, all four rotations, fractional white edges, translated crops and a 1 × 1 page. Preserve the original T209 fixtures and denial controls. Use real T61 admission, native T209 planning and T127, T128 and T186 replay on one ordered set. Keep T200 independent agreement and the eventual trusted service handoff as explicit release gates.
- [ ] Bind an unambiguous one-use private grant to this live job, accepted plan bytes, independently pinned full profile, immutable source descriptors and fixed settings. Only after the real T186 result agrees may the coordinator dispatch the exact approved set once. Reopen only the same immutable bytes and compare the actual complete replanned frame before any allocation. Consume the grant on every terminal path. Limit the new synthetic consumer to proving acceptance without drawing.
- [ ] Prove the whole-set grant is unavailable for late disagreement, wrong context, changed inputs, profile or frame, duplication, cancellation, stale deadline or missing or surplus bytes. Check no page operators or bitmap allocations, enforce bounded channels and fixed diagnostics, and show teardown. Keep T82 closed. Include independent identity measurements and source and notice obligations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate whole-set approval and rechecking from the T211 pixel and clip controls.

- in_progress — Bind a single synthetic grant to the actual complete T186 result. Check agreement before drawing in both native profiles.

- in_review — PR #604 at 0fe7084. Hosted run 52692451345 passed. Independent review assigned. Verify T186 one-use acceptance and native replan with the pinned colored set.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #604. Native acceptance needs a one-use context and the fractional 1 × 1 fixture needs a white edge.

- changes_requested — Fix 1 assigned at 0fe7084. Retire the native context on every terminal path. Exercise a repeated identical delivery and fix the tiny page for T76. Remeasure both native profiles.

- in_review — PR #604 at 1ba12ef. Hosted run 52698500278 passed. Independent review assigned. Recheck native context retirement, unchanged replay denial, the blank fractional edge and independent pins.

- in_review — APPROVE. Round 2 on PR #604. Round 2 approved. A second native consumer rejects the same approval. The tiny fractional crop is blank. Synthetic only.

- done — PR #604 squash-merged at e9a496a. Round 2 approved. A second native consumer rejects the same approval. The tiny fractional crop is blank. Synthetic only.
