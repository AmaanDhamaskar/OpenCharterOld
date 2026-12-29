# M4-T170 Match native content order and all stream payloads to preflight

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | todo |
| Branch | task/M4-T170-signing-qpdf-streams |
| Base | milestone/M4 |
| Depends on | T50, T59, T61, T75, T94, T99, T131, T157, T158, T164, T165, T169 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Complete step 7 of native agreement, covering every unique stream once and every content reference in order. Keep full syntax comparison separate.

## Scope

Private C++17 under apps/worker/src/signing/pdf_qpdf_native_* with scripts/signing/pdf_qpdf_native_* and the T138 sandbox. Include implementation paths in both triggers of .github/workflows/pdf-inspector.yml and update docs/signing-inspector-release.md. Synthetic inputs only. No new dependencies, production listener, PDF release, new command line paths or change to T82 staging denials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Resolve the exact original Contents forms before helpers including missing, single, direct array, indirect array and empty. Match every occurrence and repeat to the frame and native getPageContents after original resource checks. Enforce the closed profile and a unique consistent role for every stream including shadowed images. Reject orphaned or missing streams. Recheck identity and warning state around any helper access.
- [ ] Compare raw bytes through the public qpdf pipeline with the same original T157 span. For Flate independently require T50 framing, checksum, exact end and bounded output before generalized native decode with filtering attempted, success, no retry and no extra encoders or decoders. Require plain raw equality otherwise. Compare lengths, full decoded digest and exact sample counts to the frame. Apply checked caps and cancellation before allocation and at every read, decode and pipeline write. Reject warnings and discard all provisional results on failure.
- [ ] Bound unique totals and repeated decoded page occurrences, separators and remaining set limits separately. Carry measured page lengths to the syntax gate. Test mixed streams, shadowed images, missing and empty contents, repeat and order changes, wrong but internally consistent claims, malformed or trailing frames, limits, cancellation and late warnings. Use only bounded synthetic data in the T138 sandbox with fixed private diagnostics. Exercise the actual T61 to T94 and T139 to T164 pipeline on x86-64 and arm64. Keep the existing T75 baseline and T82 release denials. Document remaining gates and keep staging disabled.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Include every declared image and ordered contents occurrence.
