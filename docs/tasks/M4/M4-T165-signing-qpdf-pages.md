# M4-T165 Compare native PDF page order and exact inherited geometry

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T165-signing-qpdf-pages |
| Base | milestone/M4 |
| Depends on | T48, T75, T94, T99, T131, T146, T149, T157, T158, T164 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Execute agreement step 5 from the inspector release plan with the original native qpdf tree and the corresponding T164 frame.

## Scope

Private C++17 under apps/worker/src/signing/pdf_qpdf_native_* with scripts/signing/pdf_qpdf_native_* and the T138 sandbox. Include implementation paths in both triggers of .github/workflows/pdf-inspector.yml and update docs/signing-inspector-release.md. Synthetic inputs only. No new dependencies, production listener, PDF release, new command line paths or change to T82 staging denials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Check the catalog and walk the original bounded page tree without normalization. Require exact allowed keys, roles, parents, counts, reachability, depth, identity and order. Validate declared boxes and rotations including overridden declarations. Use the native integer and real types, checked millionths under T48, and the exact proven serialized forms. Reject inexact values. Preserve original declarations and identities for subsequent resources and contents interpretation before any helper can normalize them.
- [ ] Derive effective MediaBox, CropBox fallback and visible intersection including exact origins, rotation and upright 144 DPI dimensions. Match the entire T164 page projection. Compare public page and page-order helpers where their documented semantics apply after the original checks. Prove original facts and warning status are unchanged or deny. If helper checks must wait until the original resource walk, supply a separately exercised final check and explicitly document and guard its order.
- [ ] Test inherited and fully overridden declarations, direct and indirect forms, page ordering and geometry differences, depth and width boundaries, shared and cyclic identities, real precision and negative origins, fractional crops, rotations and late warnings. Use only bounded data, cancellation checkpoints and data-free failures under the T138 private diagnostic policy. Exercise actual T61 to T94 synthetic frames and the pinned T139 and T149 preflight on both x86-64 and arm64. Preserve the T75 independent baseline, T82 release denial and all existing qualification coverage. Document the remaining agreement and release gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Match the native page tree to each full-precision slot.

- in_progress — Compare the original tree and exact inherited page geometry on both architectures after T164.

- in_review — PR #559 at fcde556. Hosted run 52439362264 passed. Independent review assigned. Check original page traversal and geometry. Inspector 52439362302 and CMS 52439362163 passed.

- changes_requested — Round 1 on PR #559. Add a passing fixture inheriting both crop and rotation.

- changes_requested — Fix 1 assigned at fcde556. Prove inherited fractional CropBox and nonzero Rotate, dimensions and ancestor handles.

- in_review — PR #559 at 49358f2. Hosted run 52450426389 passed. Independent review assigned. Round 2 checks inherited fractional crop and rotation. Inspector 52450426388 and CMS 52450426416 passed.

- in_review — APPROVE. Round 2 on PR #559. Round 2 approved. Check native page order, exact inherited geometry and retained ancestor handles.

- done — PR #559 squash-merged at 302bd9a. Round 2 approved. Check native page order, exact inherited geometry and retained ancestor handles.
