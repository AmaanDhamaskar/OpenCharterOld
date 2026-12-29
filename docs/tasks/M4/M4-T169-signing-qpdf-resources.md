# M4-T169 Compare every native PDF resource declaration and page binding

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T169-signing-qpdf-resources |
| Base | milestone/M4 |
| Depends on | T49, T59, T75, T94, T99, T131, T158, T164, T165 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Execute step 6 of the inspector agreement on the original page tree. Resolve the resource graph independently and compare every effective mapping to the authenticated frame.

## Scope

Private C++17 under apps/worker/src/signing/pdf_qpdf_native_* with scripts/signing/pdf_qpdf_native_* and the T138 sandbox. Include implementation paths in both triggers of .github/workflows/pdf-inspector.yml and update docs/signing-inspector-release.md. Synthetic inputs only. No new dependencies, production listener, PDF release, new command line paths or change to T82 staging denials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T165's saved original declarations and the checked, unchanged native projection. Visit every resource declaration before any resource normalization, including unused and fully shadowed entries. Require the positive T49 and T59 profile for exact keys, direct and indirect forms, font, encoding, ProcSet and RGB image properties. Use bounded original dictionaries preserving explicit nulls. Compare decoded names by unsigned octets. Enforce exact reference identities, object roles, reachability and no ambiguous aliases. Preserve shadowed image stream identities for the stream comparison.
- [ ] Inherit the nearest complete dictionary. Compare every ordered page's effective typed bindings against T164 including inline font sentinels and indirect identities, dimensions, encoding, base font and all image stream roles. Bound work and allocation before each step with cancellation checks. Account for shared definitions, each alias, each distinct image and all visible image bindings under the documented per-source and remaining set limits. Require checked RGB sample sizes against expected decoded lengths. Actual payload comparison follows separately.
- [ ] Test inherited overrides and empty replacements, shared objects, high octets and escaped names, typed reuse, exact boundary counts, pixel budgets, unused malformed definitions and a changed frame for a valid native page. Reject warnings, contradictory roles, cycles, excess and missing bindings. Use only bounded synthetic data in the T138 sandbox with fixed private diagnostics. Exercise the actual T61 to T94 and T139 to T164 pipeline on x86-64 and arm64. Keep the existing T75 baseline and T82 release denials. Document remaining gates and keep staging disabled.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check original resources before stream agreement.

- todo — Use the verified original T165 handles for the resource walk.

- in_progress — Verify the native resource graph, aliases, typed bindings and exact budgets against T164 using the original T165 handles.

- in_review — PR #562 at ca2806c. Hosted run 52456435355 passed. Independent review assigned. Review native declarations and effective page resources. Inspector 52456435310 and CMS 52456435301 passed.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #562. Enforce T61 cumulative resource work across all slots.

- changes_requested — Fix 1 assigned at ca2806c. Include shadowed aliases in the remaining set work budget, prove two exact-limit slots accepted and third denied.

- in_review — PR #562 at e4f43c8. Hosted run 52461262900 passed. Independent review assigned. Round 2 checks cumulative resource work over ordered slots. Inspector 52461263194 and CMS 52461262893 passed.

- in_review — APPROVE. Round 2 on PR #562. Round 2 approved. Cumulative 65,536-unit resource limit verified on both architectures. Carry fixed diagnostic label to T178.

- done — PR #562 squash-merged at 21531f3. Round 2 approved. Cumulative 65,536-unit resource limit verified on both architectures. Carry fixed diagnostic label to T178.
