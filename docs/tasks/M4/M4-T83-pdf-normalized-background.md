# M4-T83 Build a fresh PDF from checked upright RGB pages

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T83-pdf-normalized-background |
| Base | milestone/M4 |
| Depends on | T48, T53, T54, T61 |
| Requirements | SIG-1, SIG-5, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Create the static background shared by the normalized review and the later filled candidate in the worker or sealed browser.

## Scope

Only internal platform-neutral helpers and tests in packages/signing/src/pdf/ and the documentation named here. Follow docs/signing-pdf.md, T29, ADR 0043 and T53. Use the injected qualified writer if needed. No package exports, dependencies, UI, production wiring, network, source PDF loading by the writer, logs or partial results. Add docs/signing-background.md and proposed decision 0056 for the deterministic background profile. Keep renderer qualification, normalized serialization, marks and candidate verification separate.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Consume one T61 document with its frozen identities, order and T48 geometry. Take a single owned opaque 8-bit RGB raster at a time from the trusted adapter. Check actual page identity, order, observed geometry, exact sizes, cancellation and remaining work before allocation and on handoff. Do not accept caller PDF objects or paths. Reject missing or extra pages and shared or changing memory.
- [ ] Use only newly created writer objects in a flat page tree, with fixed or omitted metadata, a deterministic closed resource set, direct lengths and one bounded lossless background image per page. Place at two pixels per point, upright and top-left anchored with fractional excess clipped outside the exact physical rectangle. Keep page order. No source structures or identifiers in the output. Bound compression work, intermediate memory and cumulative encoded sizes. Document the required final serialization size and isolation gates.
- [ ] Test actual T61 fixtures with synthetic raster adapters for rotated, offset, fractional and multipage cases. Reopen the T53 test serialization independently, verify exact page boxes and image transforms, and compare inflated RGB contents and deterministic bytes. Test wrong page order, sizes, excess work, mutation and cancellation. Demonstrate T54 compatibility.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Use only checked pixels and fixed drawing operations for the reviewed background.

- in_progress — Build deterministic upright RGB backgrounds with the injected T53 writer. Exercise T54 compatibility and independent reopening.

- in_review — PR #485 at 6a49d52. Hosted run 52154704533 passed. Independent review assigned. Round 1 covers deterministic flat backgrounds and T54 compatibility. CMS receipt run 52154704520 passed.

- in_review — APPROVE. Hosted run 52154704533 passed. Round 1 approved. Owned RGB buffers, exact upright geometry and deterministic flat backgrounds. T84 checks serialization and the complete set.

- done — PR #485 squash-merged at 4d7044e. Round 1 approved. Owned RGB buffers, exact upright geometry and deterministic flat backgrounds. T84 checks serialization and the complete set.
