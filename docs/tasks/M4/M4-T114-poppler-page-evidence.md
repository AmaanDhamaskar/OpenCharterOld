# M4-T114 Choose an independent source of full precision renderer page facts

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | in_progress |
| Branch | task/M4-T114-poppler-page-evidence |
| Base | milestone/M4 |
| Depends on | T48, T74, T75 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Find a verifiable way to observe the actual renderer’s page identities, ordering, effective bounds and rotation before any bitmap allocation. Keep ADR 0043 in force.

## Scope

Decision and qualification plan only in docs/decisions/0073-renderer-page-facts.md and docs/signing-renderer-facts.md. Use authoritative pinned sources. No new dependencies, executable builds, GPL source copies, changes to existing decisions, production access or policy exceptions.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Check the T74 Debian source and matching upstream APIs and licences. Trace the page count, generation and object number, selected boxes, page origin, normalized rotation, pixel rounding and actual crop decisions of the exact renderer. Explain what pdftoppm and pdfinfo can establish and how a shifted or rotated page can have the expected dimensions.
- [ ] Choose a feasible AGPL-compatible mechanism. Evaluate an isolated system utility and the existing independently qualified alternatives if needed. Check per-file and linked library terms before proposing any new linkage. Keep distribution notices, licence and source requirements explicit. Document the compatibility evidence and remaining blockers. Do not assume a separate process resolves linking restrictions inside the utility.
- [ ] Define the precise bounded representation, comparison with millionths and actual binary renderer values, and tests on both Linux architectures. Require the same immutable input, exact renderer version and settings, pre-allocation comparison for the entire set, actual output dimensions, no hidden fit or rescale, and fail-closed disagreements. Neither T75 alone nor rounded CLI output qualifies. Require further implementation and review before any deployment.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T76 found the stock raster output lacks object identities and pdfinfo rounds bounds. Keep real input disabled until a full precision comparison is enforced.

- in_progress — Qualify independent renderer page evidence and check the exact linked licence terms before implementation.
