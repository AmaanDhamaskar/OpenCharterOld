# M4-T209 Encode the actual Poppler planning observations before drawing

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T209-signing-poppler-facts |
| Base | milestone/M4 |
| Depends on | T61, T74, T94, T114, T127, T128, T186, T187, T200, T201 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Produce the T114 version-one facts from the actual Poppler dispatch across an ordered synthetic set and pass the complete frame to T186 before any allocation.

## Scope

Private C++ and tests under apps/worker/src/signing/pdf_poppler_native_* and scripts/signing/pdf_poppler_native_* plus docs/signing-poppler-probe.md. Use T201 and keep the existing packaged controls. No new dependencies, copied upstream files, public endpoints, staging, user inputs, artifact uploads or production activation. The test bridge may also use scripts/signing/pdf_renderer_* and the pinned Node environment of the existing Inspector workflow for the independent TypeScript check. In .github/workflows/pdf-inspector.yml add the existing pinned Node, pnpm and frozen fixture steps to the Poppler source jobs and include both branch triggers for the new native paths. Keep read-only permissions, credential persistence off, fixed time bounds and isolated release restrictions.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use independently pinned length, digest, order, profile identity and immutable source bytes. Check the ordered set under T29. Record the real page reference, inherited boxes and rotation, slice, Gfx window, transform, clip callback, pre-integer dimensions and allocation inputs from T187 planning at the exact T186 settings. Never fill observations from the expected T48 page. Reject any warning, recovery, incomplete traversal or overrun.
- [ ] Emit only the bounded provisional T114 frame with exact binary64 words. No page operators or bitmap allocation before complete agreement. Bind the private output to the original job. Pass the exact bytes through T127, T128 and T186 against a matching T61 review. This task cannot authorize rendering.
- [ ] Test real ordered slots and distinct rotations, translated boxes, partial and fractional crop with the required visible clip, late disagreement, changed descriptor, missing or extra facts and cancelled input. Assert the full set agrees or fails together and observe zero bitmap allocations. Keep T187 generation-one probe separate from valid T127 generation-zero pages.
- [ ] Run the packaged and rebuilt native controls on x86-64 and arm64 using the existing offline sandbox. Use only synthetic inputs and fixed diagnostics. Keep T82 closed and record licences, source and distribution obligations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Connect the pinned source build to the independent TypeScript replay.

- todo — Use the existing Inspector pins for T186 in the Poppler source job.

- in_progress — Bind the offline Poppler planning observations to T186 and verify the complete ordered synthetic set before allocating a bitmap.

- in_review — PR #597 at e3d8f9e. Hosted run 52658458836 passed. Independent review assigned. Check the immutable planning fixtures, actual Gfx facts, zero bitmap allocations and whole-set replay.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #597. The header archive adds a build input. Runtime inventory and frame publication need stronger checks.

- changes_requested — Fix 1 assigned at e3d8f9e. Remove the added header archive without using a guessed ABI. Verify exact runtime bytes and exercise cancellation during publication.

- in_review — PR #597 at 62d77ac. Hosted run 52665260257 passed. Independent review assigned. Round 2 checks pinned manifests and exact fixtures without a new dependency and cancellation through frame publication.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #597. The complete T114 profile needs an independent pin covering the probe and identity records.

- changes_requested — Fix 2 assigned at 62d77ac. Pin the four complete measured profiles before staging and test an altered executable or identity with unchanged runtime manifest.

- in_review — PR #597 at d544cb7. Hosted run 52671451479 passed. Independent review assigned. Round 3 checks all four complete profiles and the independent probe mismatch control.

- in_review — APPROVE. Round 3 on PR #597. Round 3 approved. All four native profiles independently pinned. Fixture identity and T61 traversal establish completeness. T82 remains closed.

- done — PR #597 squash-merged at 0c31937. Round 3 approved. All four native profiles independently pinned. Fixture identity and T61 traversal establish completeness. T82 remains closed.
