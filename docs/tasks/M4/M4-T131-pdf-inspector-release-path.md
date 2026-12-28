# M4-T131 Choose a supported PDF inspection path for standard signing

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | changes_requested |
| Branch | task/M4-T131-pdf-inspector-release-path |
| Base | milestone/M4 |
| Depends on | T03, T61, T73, T74, T75, T76, T82, T94, T99, T114 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Resolve how to qualify standard PDF inspection without shipping the affected Pillow build. Preserve independent checks and leave all existing deployment denials in place.

## Scope

Docs only. Proposed ADR 0075, docs/signing-inspector-release.md and cross-links from docs/signing-inspector.md and docs/signing-renderer-runtime.md. No dependency change, runtime edit, inspection of user files or activation. Consult official upstream sources and current release records. Do not attempt to reproduce vulnerabilities.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Recheck T82 remediation and provenance on both native Linux targets using the latest public records. Cite exact sources and the most recent hosted advisory check. If a supported official fixed build exists, describe the verified upgrade inputs, exact ABI and distribution constraints and necessary fresh tests. Otherwise select a supported inspection path that omits Pillow, assessing the pinned qpdf public library and an independent alternative. Verify actual available APIs and support. Keep the T74 renderer free of affected wheels in any proposed deployment.
- [ ] Trace every T61, T94, T99 and T75 agreement check to a specific implementation step with independent parser evidence, including serialized facts, inherited boxes, resource alias accounting, all stream digests, ordered content, syntax warnings, exact xref offsets and denial of recovery. Address limits before decoding or traversing, precision, cancellation, private diagnostics, trust in the exact admitted input, isolation and applicability to T114.
- [ ] Identify exact upstream versions, hashes or signed build provenance, bundled component sources and redistribution obligations. Include focused implementation and differential test steps on both architectures, retaining all current controls and a mandatory negative check for the affected build. Separate the synthetic-only toolchain from release material. Record unresolved constraints and fail closed if any gate cannot be met.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The 2026-12-28 advisory check in run 52209705456 still lists no fixed Pillow version. Establish a supported route to standard PDF release.

- in_progress — Check official remediation and identify the supported, independently verifiable inspector release path. Retain synthetic-only staging.

- in_review — PR #514 at c2e9f9b. Hosted run 52238925204 passed. Independent review assigned. ADR 0075 proposes native qpdf. Both inspector jobs passed in run 52238925205. Production inspection stays disabled.

- changes_requested — Round 1 on PR #514. Cite both PR advisory checks and account for the temporary Canonical lookup failure.
