# M4-T73 Qualify the Python PDF inspector and its native dependencies

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T73-pdf-inspector-pins |
| Base | milestone/M4 |
| Depends on | T03, T57 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Give the standard-mode inspector a reproducible Python runtime with a verified qpdf version and a complete dependency and licence inventory.

## Scope

Qualification only in scripts/signing/, a separate read-only check workflow under .github/workflows/, docs/signing-inspector.md and proposed decision 0050. Follow ADR 0028. No production access, untrusted document processing, deploy or publishing.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Verify the current supported pikepdf and qpdf releases against official sources and ADR 0028, advisory status, compatible CPython and Linux glibc requirements. Pin the interpreter line and lock all wheels by exact version and SHA-256 for x86-64 and arm64 including transitives. Require the expected native library at runtime. Review wheel contents and licence obligations, including bundled native components, source availability and redistribution notices. List copyleft and unusual licences in the PR.
- [ ] Use a disposable isolated environment, verified binary-only install without mutable resolution, least privilege, time and byte bounds, fixed origins and no cache publication. Test a clean static PDF and rejection of malformed input by the actual pinned inspector with recovery off and warnings treated as failure. Exercise mismatched hashes, versions and missing dependency. Never include parser output in diagnostics.
- [ ] Run on the PR and relevant future changes. Keep checkout read-only with credentials persistence disabled and action versions pinned. Record exact native platforms exercised, commands and remaining isolation checks. If a proposed pin is unavailable document the evidence and agree a compatible alternative in the decision before any production use.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Qualify a locked Python inspector independently of any application parser.

- in_progress — Verify locked Python and native inspector versions, notices and strict synthetic controls on Linux in a separate read-only qualification workflow.

- in_review — PR #469 at 874bb16. Hosted run 52097365366 passed. Independent review assigned. Check native inspector run 52097365307, dependency integrity, licences, warnings and offline controls. T82 tracks the Pillow advisory.

- changes_requested — Round 1 on PR #469. The lxml inventory needs to distinguish two unlicensed stylesheets and the separate ISO/IEC schema terms.

- changes_requested — Fix 1 assigned at 874bb16. Fix 1 assigned at 874bb16. Verify and document the lxml resources and require exclusion or permission before redistribution.

- in_review — PR #469 at e3d9f7a. Hosted run 52101347074 passed. Independent review assigned. Round 2 checks lxml notices and qualification on both architectures in run 52101347070.

- changes_requested — Round 2 on PR #469. The Pillow native inventory needs Raqm, FriBiDi loader, possible host library and zlib implementation evidence for both wheels.

- changes_requested — Fix 2 assigned at e3d9f7a. Verify both architectures, native component licences and redistribution terms against the actual artifacts and upstream sources.

- in_review — PR #469 at 8c02725. Hosted run 52105979015 passed. Independent review assigned. Round 3 checks actual native Pillow dependencies and both hosted inspector jobs in run 52105979017.

- in_review — APPROVE. Hosted run 52105979015 passed. Round 3 approved. Inspector run 52105979017 passed on native x86-64 and arm64. Synthetic tests only until T82, redistribution review and isolation checks.

- done — PR #469 squash-merged at 0757d38. Round 3 approved. Inspector run 52105979017 passed on native x86-64 and arm64. Synthetic tests only until T82, redistribution review and isolation checks.
