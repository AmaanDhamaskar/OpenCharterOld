# M4-T157 Read the bounded preflight projection in the native inspector

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T157-signing-qpdf-projection |
| Base | milestone/M4 |
| Depends on | T94, T99, T131, T138, T139, T146, T149 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Give T146 a native reader for T149 version 1 that retains every exact expected value for comparison in the original parser tree.

## Scope

Private C++17 under apps/worker/src/signing/pdf_qpdf_native_* with scripts/signing/pdf_qpdf_native_* and the T138 sandbox. Include implementation paths in both triggers of .github/workflows/pdf-inspector.yml and update docs/signing-inspector-release.md. Synthetic inputs only. No new dependencies, production listener, PDF release, new command line paths or change to T82 staging denials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Decode the private projection in memory against separately supplied trusted slot, count, source length, SHA-256 digest and remaining budgets. Keep source bytes with the original isolated job. Require exact header, version, reserved fields, sizes and end, and every T149 work, depth, object, entry, scalar and span limit. Bound work, recursion and memory before allocations and avoid integer overflow. Require no parser open on failed decoding, cancellation or slot mismatch. Provide only a data-free failure.
- [ ] Preserve every tag, value, octet and identity, including ordered arrays, dictionary keys with binary octets, explicit nulls, raw numeric spellings and both trailer ID strings. Check closed trailer, object numbering and generation, object offsets and stream spans including empty payloads, references, duplicate keys and scalar grammar. Derive the complete T146 layout without using the native PDF tree for expected facts. Guard ownership for the full comparison lifetime.
- [ ] Feed actual T149 projection bytes through the reader and T146 in the existing network-free x86-64 and arm64 jobs. Include reordered objects and detached values. Verify complete direct value retention with independently expected values, truncated and trailing data, wrong slot or source, limits, malformed tags, invalid layouts and cancellation. Document the remaining authenticated descriptor handoff, native value comparisons and release gates. No PDF acceptance result.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Decode exact T149 expectations before comparing native values.

- in_progress — Read T149 in the isolated native inspector and check complete T146 layout expectations on both architectures.

- in_review — PR #546 at d90cd2f. Hosted run 52383117080 passed. Independent review assigned. Round 1 checks the native projection reader against T149, trusted source identity and T146 on both platforms.

- changes_requested — Round 1 on PR #546. Round 1 requires checking the full header line ending and exact stream spans against the serialized source before opening qpdf.

- changes_requested — Fix 1 assigned at d90cd2f. Match T139 line endings and derive the stream start and length from the original dictionary with bounded pre-open checks. Exercise both native targets.

- in_review — PR #546 at a21d421. Hosted run 52389426467 passed. Independent review assigned. Round 2 checks the full source header and exact serialized stream start and length before native parsing.

- in_review — APPROVE. Hosted run 52389426467 passed. Round 2 approved. The native reader verifies projected header and payload spans before opening qpdf. Both inspector targets and the workspace passed after retries.

- done — PR #546 squash-merged at c8e6119. Round 2 approved. The native reader verifies projected header and payload spans before opening qpdf. Both inspector targets and the workspace passed after retries.
