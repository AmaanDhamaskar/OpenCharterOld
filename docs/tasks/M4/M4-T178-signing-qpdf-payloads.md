# M4-T178 Verify raw and decoded payloads for each unique native PDF stream

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T178-signing-qpdf-payloads |
| Base | milestone/M4 |
| Depends on | T50, T59, T61, T75, T94, T99, T131, T157, T158, T164, T165, T169 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Complete the unique stream checks in step 7 before separate comparison of original page occurrence order. Retain each verified stream's identity and measurements with the original T169 owner.

## Scope

Private C++17 under apps/worker/src/signing/pdf_qpdf_native_* with scripts/signing/pdf_qpdf_native_* and the T138 sandbox. Include implementation paths in both triggers of .github/workflows/pdf-inspector.yml and update docs/signing-inspector-release.md. Synthetic inputs only. No new dependencies, production listener, PDF release, new command line paths or change to T82 staging denials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require exact agreement on all native streams including each shadowed image. Compare raw bytes through the public qpdf pipeline with the original T157 serialized span. For plain data require raw and decoded equality. For Flate require T50 framing, checksum, exact end and bounded output before generalized native decoding. Require filtering attempted and success, flags zero, no retry and no additional encoders or decoders. Use only the existing qualified library closure. If using the existing zlib runtime directly, check header and library provenance, compatibility and licence.
- [ ] Match every stream length, full decoded SHA-256, role, dimensions and exact RGB sample count. Apply checked caps and cancellation before allocation and at every read, decode and pipeline write. Enforce all T50 per-stream and per-document limits and carry the smaller remaining T61 set balance across ordered slots including stream work. Preserve T169 resource-work balances. Never debit the same occurrence or stream twice in a single budget. Retain only bounded metadata for later comparison. Reject warnings and discard all provisional results on failure.
- [ ] Test mixed plain and Flate streams, shadowed images, empty payloads, altered data, valid but crossed claims, malformed and trailing frames, exact bounds and overflow across documents, cancellation, failed pipeline and late warnings. Use only bounded synthetic data in the T138 sandbox with fixed private diagnostics. Exercise the actual T61 to T94 and T139 to T164 pipeline on x86-64 and arm64. Keep the existing T75 baseline and T82 release denials. Document remaining gates and keep staging disabled.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify unique stream bytes before T170 compares every ordered page occurrence.

- in_progress — Check unique stream payloads and include T169's fixed original resource agreement label in the diagnostic allowlist.

- in_review — PR #565 at 4312ffe. Hosted run 52469648201 passed. Independent review assigned. Inspector 52469648076 and CMS 52469648071 passed. Review native payload agreement and cumulative work limits.

- in_review — APPROVE. Round 1 on PR #565. Round 1 approved. Native stream checks passed on both architectures after one x86-64 retry at the same head. T170 to correct the qpdf documentation link.

- done — PR #565 squash-merged at b2bbc44. Round 1 approved. Native stream checks passed on both architectures after one x86-64 retry at the same head. T170 to correct the qpdf documentation link.
