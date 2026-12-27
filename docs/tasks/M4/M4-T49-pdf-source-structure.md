# M4-T49 Reject interactive and ambiguous structures in unsigned source PDFs

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T49-pdf-source-structure |
| Base | milestone/M4 |
| Depends on | T39, T47 |
| Requirements | SIG-1, SIG-5, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Block active document features and prior signatures before a source reaches either isolated renderer.

## Scope

Internal platform-neutral modules in packages/signing/src/pdf/ and focused tests. Follow decision 0028 and docs/signing-pdf.md. Keep parsing confined to isolated jobs when integrated. No package exports, new dependencies, secrets, network, process launcher, UI or production wiring. Use bounded synthetic inputs, fixed failures and no content diagnostics. Only the static source object policy and docs/signing-pdf-sources.md. Reuse the T39 layout and T47 page tree. Resource subtype validation, decoded stream inspection and rendering remain separate required stages.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Apply a conservative positive profile for source catalog, page tree, pages and optional descriptive metadata. Reject incompatible roles, alternate catalogs and unexpected viewer controls. Inspect every serialized dictionary including nested and unreferenced objects using decoded names and bounded reference resolution. Deny actions, scripts, annotations, forms, prior signatures and timestamps, file specifications, external references, attachments, rich media, optional content, embedded viewer instructions and other nonstatic structures. Bound visits and avoid expansion through repeated references.
- [ ] Return only a structural result to subsequent mandatory gates. Document the permitted keys, where resource and content checks must still run, how previous originals are preserved and why this source-only check cannot admit a sealed output or authorize display by itself.
- [ ] Test static multi-page positive controls and direct, indirect, escaped, nested, unreferenced and aliased forbidden entries, including empty signature fields. Check that data strings or opaque stream bytes resembling structure are never interpreted by keyword search. Cover limits and fixed errors.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate whole-file source policy from the later resource and operator profile.

- in_progress — Check the static unsigned source structure across every dictionary. Keep the independent stream, resource and drawing checks for T50 and T59 through T61.

- in_review — PR #453 at 0665835. Hosted run 52066917325 passed. Independent review assigned. Check structural role assignment, whole-file coverage, limits and denial of active features independent of later resource checks.

- in_review — APPROVE. Hosted run 52066917325 passed. Round 1 approved. Checks cover the entire static layout, including detached dictionaries and decoded names.

- done — PR #453 squash-merged at 6c58277. Round 1 approved. Checks cover the entire static layout, including detached dictionaries and decoded names.
