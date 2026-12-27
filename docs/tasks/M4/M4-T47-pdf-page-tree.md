# M4-T47 Resolve the exact ordered pages of a single PDF revision

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T47-pdf-page-tree |
| Base | milestone/M4 |
| Depends on | T29, T39 |
| Requirements | SIG-1, SIG-5, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Give both isolated processing paths one bounded interpretation of the page tree before rendering, comparing counts or placing fields.

## Scope

Internal platform-neutral modules in packages/signing/src/pdf/ and focused tests. Follow decision 0028 and docs/signing-pdf.md. Keep parsing confined to isolated jobs when integrated. No package exports, new dependencies, secrets, network, process launcher, UI or production wiring. Use bounded synthetic inputs, fixed failures and no content diagnostics. Only page tree traversal, inherited value selection and docs/signing-pdf-pages.md. Leave box normalization and pixel calculations to T48, source admission to T49 and later tasks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Consume a validated T39 layout. Walk the catalog’s Pages tree in Kids order with required generation-zero references, concrete Page and Pages types, exact parent back-links, direct child arrays and exact positive descendant counts. Reject streams as nodes, missing or extra page nodes, repeated children, aliases, cycles and conflicting identities. Enforce depth, work and T29 page limits before expanding or appending.
- [ ] Return stable per-page object identities and the effective inherited MediaBox, CropBox, Rotate and Resources values or references from the nearest defining ancestor. Require an effective MediaBox. Reject unsupported UserUnit scaling. Document the supported subset and which later checks must still pass before any rendering.
- [ ] Use serialized fixtures through T39. Test nested trees in different object and page orders, exact inheritance and overrides, duplicate or orphan pages, conflicting counts and parents, malformed references, cycles, page and depth limits and fixed diagnostics.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Validate page identities and counts before geometry and resource admission.

- in_progress — Resolve exact page order, counts and inherited properties from T39 before geometry or resource admission.

- in_review — PR #445 at fec3962. Hosted run 52053961096 passed. Independent review assigned. Check bounded traversal, exact page and parent identities, orphan detection, inheritance and count validation.

- in_review — APPROVE. Hosted run 52053961096 passed. Round 1 approved. T39 page trees now have bounded traversal, exact order, identity and nearest-ancestor attributes.

- done — PR #445 squash-merged at bce98de. Round 1 approved. T39 page trees now have bounded traversal, exact order, identity and nearest-ancestor attributes.
