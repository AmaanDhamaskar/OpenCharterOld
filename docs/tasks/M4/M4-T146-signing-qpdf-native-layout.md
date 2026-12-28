# M4-T146 Compare native qpdf object offsets and identities with preflight

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T146-signing-qpdf-native-layout |
| Base | milestone/M4 |
| Depends on | T61, T75, T94, T99, T131, T138, T139 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Implement the native open, xref and trailer checks in step 4 of the inspector agreement using the exact qpdf library that T138 qualified. Keep the parser and its source together for later traversal.

## Scope

Private C++17 under apps/worker/src/signing/ for the qpdf adapter. Exercise it in scripts/signing/pdf_qpdf_native_* with the T138 sandbox. Include changed adapter paths in both triggers of .github/workflows/pdf-inspector.yml and update docs/signing-inspector-release.md. Synthetic inputs only. No production listener, release enablement, new dependency, service credentials, source admission changes, rendering or weakening T82.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Consume one bounded immutable source and independently supplied T139 layout expectations in memory. Check limits, object identities, offsets and ranges before use. Configure private output sinks, no recovery, no xref streams and strict warning handling before processMemoryFile. Check header, loaded version and mappings in the qualified sandbox. Preserve the source and logger through destruction of every parser object. Fail closed with data-free results on any error, diagnostic, warning, disagreement or cancellation.
- [ ] Check the complete native xref against preflight. Require the exact offsets for all type 1 generation zero objects, with only the permitted free sentinel exception. Check the root, closed trailer and permitted optional entries against preflight and reject encryption or linearization. Resolve every object, checking native identity and top-level kind including stream versus dictionary, and distinguish a proven serialized null from a missing object. Bound work, avoid following cycles and check delayed warnings. Preserve the original tree for the later direct-value, resource and geometry checks. Do not issue an acceptance receipt for a PDF.
- [ ] Run tests in both native inspector lanes using the existing private T138 controls. Compare multiple valid layouts, including non-physical object order, permitted optional trailer entries and a detached null. Test inconsistent scope or offsets, missing and extra expected objects, unexpected generation or type, root mismatch, warnings, cancellation, empty and over-budget input. Keep the existing drift, isolation, cleanup and staging denial tests. Document the remaining private handoff, structural, stream, syntax and renderer checks and licence inventory.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Implement the T131 native layout check inside the existing synthetic qualification. Keep release blocked.

- in_progress — Implement the native layout comparison inside the pinned T138 sandbox. Keep the T82 staging denial and native checks on both targets.

- in_review — PR #535 at f6e8a34. Hosted run 52330308239 passed. Independent review assigned. Compare native qpdf layout against T139 on both architectures. Release stays blocked.

- in_review — APPROVE. Hosted run 52330308239 passed. Round 1 approved. Both native qpdf targets compared the complete xref and top-level identities against preflight. T82 staging remains denied.

- done — PR #535 squash-merged at ab9ed68. Round 1 approved. Both native qpdf targets compared the complete xref and top-level identities against preflight. T82 staging remains denied.
