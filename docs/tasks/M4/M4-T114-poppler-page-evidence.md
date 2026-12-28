# M4-T114 Choose an independent source of full precision renderer page facts

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T114-poppler-page-evidence |
| Base | milestone/M4 |
| Depends on | T48, T74, T75 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Find a verifiable way to observe the actual renderer’s page identities, ordering, effective bounds and rotation before any bitmap allocation. Keep ADR 0043 in force.

## Scope

Decision and qualification plan only in docs/decisions/0073-renderer-page-facts.md and docs/signing-renderer-facts.md. Use authoritative pinned sources. For pre-review research only, the task PR may temporarily include .github/workflows/m4-t114-source.yml to verify official Debian source metadata when the connector cannot retrieve it. Use a bounded read-only job, limited to this task PR, with no secrets, new action dependencies or execution of downloaded source. Check signed provenance. Report only fixed results, digests and public version and patch metadata. Remove the workflow before review and link the research commit and run. No new dependencies, executable builds, GPL source copies, changes to existing decisions, production access or policy exceptions.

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

- in_progress — The connector cannot fetch Debian Sources directly. Check signed Debian inputs in a temporary read-only PR job and retain the evidence link.

- in_review — PR #499 at aae5fa5. Hosted run 52190554246 passed. Independent review assigned. Check full precision, exact renderer code, utility feasibility, source evidence and distribution terms.

- changes_requested — Round 1 on PR #499. Verify the exact Debian matrix handoff. Specify the post-clamp crop comparison.

- changes_requested — Fix 1 assigned at aae5fa5. Repeat the temporary signed-source probe with enforced range checks and fix the crop example and citations.

- in_review — PR #499 at cac9b40. Hosted run 52194517185 passed. Independent review assigned. Round 2 checks the 34 signed source matches and the visible intersection comparison.

- in_review — APPROVE. Hosted run 52194517185 passed. Round 2 approved. Signed Debian sources matched all 34 ranges. Actual renderer integration, licensing and T82 clearance remain open.

- done — PR #499 squash-merged at 896d91f. Round 2 approved. Signed Debian sources matched all 34 ranges. Actual renderer integration, licensing and T82 clearance remain open.
