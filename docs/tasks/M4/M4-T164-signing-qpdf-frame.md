# M4-T164 Bind native inspector expectations to the exact admitted frame

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T164-signing-qpdf-frame |
| Base | milestone/M4 |
| Depends on | T94, T99, T131, T138, T139, T146, T149, T157, T158 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Use the actual T94 version 1 wire format for all upcoming native page, resource and stream comparisons. Check the frame against the same original input and retained T157 projection.

## Scope

Private C++17 under apps/worker/src/signing/pdf_qpdf_native_* with scripts/signing/pdf_qpdf_native_* and the T138 sandbox. Include implementation paths in both triggers of .github/workflows/pdf-inspector.yml and update docs/signing-inspector-release.md. Synthetic inputs only. No new dependencies, production listener, PDF release, new command line paths or change to T82 staging denials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Read one fixed version 1 frame in private memory with a separately supplied trusted ordinal, count, expected source length and digest and remaining T99 and T157 budgets. Check every header, size, reserved field, record, order, identity, reference, decoded octet, enum and geometry invariant in the handoff specification and T99. Reject trailing or unused data. Debit remaining whole-set and per-document limits independently with checked arithmetic, prior to allocation. Preserve names without character conversion, repeated references and all exact page, resource and stream facts.
- [ ] Bind the exact source bytes from that frame to the T157 projection and T158 open. Match root and ordered objects, every stream ID and raw span length. Keep the immutable bytes, parser, expected values and frame facts together through comparison. Reject source changes or contradictory claims. Values from the frame remain expectations requiring independent native interpretation. No release or parser admission on malformed frame input.
- [ ] Test exact parity with T99 on positive and negative synthetic controls including mixed roles, binary names, aliasing, repeated contents, multiple ordered slots, corrupt or crossed frame fields, exhausted budgets, changed source, missing data and cancellation. Use only bounded data, cancellation checkpoints and data-free failures under the T138 private diagnostic policy. Exercise actual T61 to T94 synthetic frames and the pinned T139 and T149 preflight on both x86-64 and arm64. Preserve the T75 independent baseline, T82 release denial and all existing qualification coverage. Document the remaining agreement and release gates. Correct the T146 summary to reflect T158's completed original value checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Read all trusted frame expectations before the native page walk.

- todo — Include the T158 reviewer’s correction to the T146 qualification summary.

- in_progress — Read T94 native expectations against the exact source and T158 projection. Keep the inspector synthetic only.

- in_review — PR #556 at 99d9644. Hosted run 52427008456 passed. Independent review assigned. Round 1 checks T99 parity on both native lanes. Inspector 52427008562 passed after qpdf metadata retries. CMS 52427008646 passed.

- changes_requested — Round 1 on PR #556. Test exact source identity with a syntactically valid change.

- changes_requested — Fix 1 assigned at 99d9644. Require both readers to deny a changed binary comment with the original digest. Prove the alternate synthetic input is otherwise valid.

- in_review — PR #556 at 6ffbf62. Hosted run 52433119424 passed. Independent review assigned. Round 2 checks the alternate input with unchanged PDF layout. Inspector 52433119337 and CMS 52433119362 passed.

- in_review — APPROVE. Hosted run 52433119424 passed. Round 2 approved. Frame and source digest bound before qpdf, including one-byte control on both architectures.

- done — PR #556 squash-merged at 16030f9. Round 2 approved. Frame and source digest bound before qpdf, including one-byte control on both architectures.
