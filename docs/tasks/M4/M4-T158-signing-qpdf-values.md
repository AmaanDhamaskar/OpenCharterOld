# M4-T158 Compare the original qpdf tree with every serialized value

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T158-signing-qpdf-values |
| Base | milestone/M4 |
| Depends on | T75, T131, T138, T139, T146, T149, T157 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Complete inspector agreement step 4 on the original T146 tree before any page helper, resource or content processing.

## Scope

Private C++17 under apps/worker/src/signing/pdf_qpdf_native_* with scripts/signing/pdf_qpdf_native_* and the T138 sandbox. Include implementation paths in both triggers of .github/workflows/pdf-inspector.yml and update docs/signing-inspector-release.md. Synthetic inputs only. No new dependencies, production listener, PDF release, new command line paths or change to T82 staging denials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Compare every T157 object and the complete trailer recursively using the qualified native library on the same immutable slot. Require exact direct or indirect form, reference identity and generation without recursive dereference, ordered array members, complete dictionary key sets and octets, stream dictionaries, names, booleans and decoded string bytes including both IDs. Compare exact integer values without overflow and real token semantics without binary floating-point conversion. Keep the original step 4 rule that a reference targeting a null object fails, even when that reference retains the correct identity. Include a synthetic negative control and keep the positive control for detached null objects. Check serialized null positions and fixed limits where the API normalizes values, rejecting any unexplained omission, addition, type change or coercion.
- [ ] Keep original native handles, logger and input alive. Observe the T146 cancellation and diagnostic policy during every pass and through destruction. No automatic repair, mutable page helpers, unbounded traversal, parser fallback or premature success. Document all required representational equivalences against the pinned qpdf API, the serialized checks backing them, and remaining page, stream and release requirements.
- [ ] Run native qualification with actual T149/T157 projected fixtures and exact T146 opens on x86-64 and arm64. Cover shared references and cycles without expanding them, changed nested keys or values with unchanged top-level type, paired ID mismatches, binary strings, names, numeric boundaries, explicit nulls, stream dictionaries, extra or missing nodes and late failure. Verify fixed errors without diagnostic output.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Compare native and serialized values before any page helpers.

- in_progress — Check each projected value against the original qpdf tree before page helpers or resource processing.

- in_progress — Preserve step 4's denial of references to null targets while retaining explicit detached nulls.

- in_review — PR #550 at 52adf83. Hosted run 52401276172 passed. Independent review assigned. Round 1 checks original tree values, reference identity and null targets on both native inspector platforms.

- in_review — APPROVE. Hosted run 52401276172 passed. Round 1 approved. T158 compares all original native values and rejects references to null on both platforms. Update the T146 summary in T164.

- done — PR #550 squash-merged at 1a3c1f5. Round 1 approved. T158 compares all original native values and rejects references to null on both platforms. Update the T146 summary in T164.
