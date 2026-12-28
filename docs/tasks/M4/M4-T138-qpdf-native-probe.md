# M4-T138 Prove the pinned qpdf public C++ API on both native targets

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T138-qpdf-native-probe |
| Base | milestone/M4 |
| Depends on | T73, T74, T75, T82, T114, T131 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Establish a repeatable native build and smoke test for the T131 inspector with the exact upstream library and matching headers. Keep the probe confined to synthetic inputs.

## Scope

Only scripts/signing/ native probe and staging helpers, .github/workflows/pdf-inspector.yml and docs/signing-inspector-release.md. Reuse T74 pins and the existing two native Linux jobs. No release staging, application input path, user data, credential, pikepdf changes, release image or production enablement.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Select the T131 exact release tarball headers and the T74 qualified ZIP library for each native CPU. Check official release digests, sizes, archive contents, architecture, compiler and C++ runtime identity, SONAME, loaded objects, header and runtime version. Keep all inputs bounded and isolated, preserve the existing native provenance comparisons, deny alternate or missing libraries, and do not link against the wheel. Document exact build inputs, actual licence inventory and remaining GPG, Sigstore, source and redistribution checks required for release.
- [ ] Compile and execute a small C++17 probe with keyless network-free execution, read-only runtime, bounded resources, cleanup and private diagnostics. Use a fixed synthetic PDF to confirm the public API surface required by T131 including disabled recovery, suppressed and detectable warnings, memory input, xref offsets, exact real strings and byte names, page order, raw and filtered pipeline status and bounded parser callbacks. Probe only the supported subset. Return fixed results and public build identities only.
- [ ] Demonstrate both native probes and negative controls in the PDF inspector workflow. Include wrong identity, an unsuccessful native comparison, attempted dependency drift and fixed failure diagnostics. Keep the T82 release refusal, synthetic Python qualification and renderer checks unchanged in coverage. No shipment or use on untrusted files.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Confirm linkage and supported public APIs before adding the frame and parser.

- in_progress — Prove direct qpdf linkage in both native jobs using only bounded synthetic cases. Retain all staging denials.

- in_review — PR #518 at 3b9bb7d. Hosted run 52250843375 passed. Independent review assigned. Both native C++ probes passed after an arm64 cleanup retry. Recheck sandbox cleanup.

- changes_requested — Round 1 on PR #518. Bound and confirm disposable resource cleanup and isolate the AppImage unpacker from host files.

- changes_requested — Fix 1 assigned at 3b9bb7d. Confine extraction to the required input and isolated scratch. Protect import and check exact cleanup even after interruption and operational failure.

- in_review — PR #518 at 235c3aa. Hosted run 52256747830 passed. Independent review assigned. Round 2. Inspector run 52256747838 passed after an arm64 image import retry. Check extraction confinement and teardown.

- changes_requested — Round 2 on PR #518. Confirm terminal daemon outcomes and effective read-only mounts. All three fresh arm64 attempts failed.

- changes_requested — Fix 2 assigned at 235c3aa. Fix 2. Fixed diagnostic checks localized job 161608505316 to library drift, 161609484984 to extraction isolation, and 161610661549 to the API control. Check shared sandbox execution and require fresh native success.

- in_review — PR #518 at 1c49ad0. Hosted run 52262874141 passed. Independent review assigned. Fix 2. Both architectures passed including three arm64 runs. Independently verify daemon cleanup, isolation and native results.

- in_review — APPROVE. Hosted run 52262874141 passed. Round 3 approved. Synthetic qpdf linkage and sandbox controls passed on both native targets. Release gates remain closed.

- done — PR #518 squash-merged at d6ba49c. Round 3 approved. Synthetic qpdf linkage and sandbox controls passed on both native targets. Release gates remain closed.
