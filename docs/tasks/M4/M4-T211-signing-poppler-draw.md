# M4-T211 Bind the checked set to the actual Splash draw

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T211-signing-poppler-draw |
| Base | milestone/M4 |
| Depends on | T61, T74, T76, T94, T114, T127, T128, T186, T187, T200, T209, T210, T217 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Draw one synthetic slot at a time from the same approved source set and carry the live geometry checks through the first and final pixels.

## Scope

Use apps/worker/src/signing/pdf_poppler_native_*, scripts/signing/pdf_poppler_native_*, scripts/signing/pdf_renderer_poppler_* and docs/signing-poppler-probe.md. Keep the existing packaged and source checks and T210 allocation denials on both CPU architectures. Allow a separate bounded matrix profile in .github/workflows/pdf-inspector.yml with the same pins, read-only permissions, isolation and no persisted credentials. No new dependencies, public exports, staging approval, production use, artifact uploads or real data. The T76 reader and edge check may be extracted without changing their behavior from apps/worker/src/signing/pdf_standard_renderer.py to a dependency-free private module used in both paths. Include its packaging under scripts/signing/pdf_renderer_* as needed. Keep the new native path independent of pikepdf and Pillow.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Keep the complete ordered plans and immutable descriptors for the original T209 job. Consume the T217 one-use grant only after real T186 approval. Extend T210's narrowly allowed geometry to the T217 synthetic dimensions with exact preallocation checks and complete independently pinned profile verification. Recheck the actual dispatch and plan immediately before any allocation. Require T210 success. Verify the exact matrix and active crop during draw. Deny stale, changed, partial, replayed or cancelled work, including late failures.
- [ ] Enforce the T114 draw profile including opaque white top-down RGB, fixed 144 DPI, no annotation rendering or antialiasing and the T76 white fractional edge policy. Enforce T29 residual surface and byte limits. Check one provisional P6 result at a time with the T76 reader. No usable prefix, no artifacts on failure. Keep unqualified font paths unavailable.
- [ ] Check actual colored corners at all rotations, fractional and translated crops, wrong or absent clipping, incorrect transform, mismatched source, failure after a successful first page, extra output, cancellation and deadlines. Prove job and buffer cleanup. Document the font, transport, process and release requirements still outstanding.
- [ ] Run the packaged and rebuilt native controls on x86-64 and arm64 using the existing offline sandbox. Use only synthetic inputs and fixed diagnostics. Keep T82 closed and record licences, source and distribution obligations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check live rendering against the approved plans with synthetic pages.

- todo — Allow separate bounded jobs for the modified build to preserve the original source and packaged checks.

- todo — Draw only the T217 authorized synthetic set and reuse the T76 pixel and edge checks without importing Pillow.

- in_progress — Check actual Splash draw, clip, allocation and pixel output with the approved T217 fixtures on both native architectures.

- in_review — PR #607 at f6a1e61. Hosted run 52710613332 passed. Independent review assigned. Check live clipping, allocation and actual output. Browser route assertion passed on retry.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #607. The startup bitmap precedes the live dispatch checks and the late expiry test does not exercise a normal checkpoint.

- changes_requested — Fix 1 assigned at f6a1e61. Require actual dispatch and Gfx checks before startup allocation, with a zero-allocation denial control. Exercise normal deadline checkpoints after page one and update the profile guide.

- in_review — PR #607 at 69f5e7d. Hosted run 52726839123 passed. Independent review assigned. Recheck zero allocations on dispatch or Gfx rejection and expiry after the first page.

- in_review — APPROVE. Round 2 on PR #607. Round 2 approved. Both native architectures passed live draw and preallocation controls on synthetic fixtures. T82 still blocks release.

- done — PR #607 squash-merged at 28b680b. Round 2 approved. Both native architectures passed live draw and preallocation controls on synthetic fixtures. T82 still blocks release.
