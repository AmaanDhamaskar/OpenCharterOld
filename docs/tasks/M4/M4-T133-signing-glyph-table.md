# M4-T133 Generate and check the fixed signing glyph table

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T133-signing-glyph-table |
| Base | milestone/M4 |
| Depends on | T17, T85, T86 |
| Requirements | SIG-1, SIG-3, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Provide the exact 189 bitmap glyphs in ADR 0057 for use in the worker and authorized browser without loading a font at runtime.

## Scope

Vendor only the exact pinned Spleen BDF and upstream BSD-2-Clause notice under packages/signing/third-party/spleen/. Put a deterministic offline generator under packages/signing/scripts/, its generated internal table, lookup and tests under packages/signing/src/pdf/ and distribution instructions in docs/signing-marks.md. No network at build or runtime, change to package dependencies, public exports, writer, page drawing or UI.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Fetch from the official release and compare the tag, commit, file identity, notice and BDF metrics against T86. Record source and SHA-256 of the exact inputs. Retain the unmodified BDF and notice. Reproduce upstream terms and attribution for the derived table and specify how to include them in worker, browser and export materials. Record the BSD-2-Clause component in the PR. Link the T130 and T131 tasks in the mark integration handoff.
- [ ] Generate only the exact permitted glyph repertoire. Require all T86 metrics, row and pad rules, glyph distinctness, ink minima and the empty space. Provide a browser-safe private lookup with strict scalar admission and no mutable shared output, fallback, host font or normalization. Keep the generator and source BDF outside runtime bundles.
- [ ] Reproduce and compare the committed output during the regular tests with no download. Exercise malformed inputs, missing or duplicated characters, unsupported scalars, altered metrics, changed samples, build drift and returned-buffer edits. Independently check the full supported set and include literal samples for space, punctuation, digits, letters and an accent.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Acquire only the exact T86 release and notice, then prove the offline derivation.

- in_progress — Implement the T86 glyph table with the pinned upstream BDF and BSD-2-Clause notice. Verify offline reproducibility.

- in_review — PR #528 at dc6a7ba. Hosted run 52303146716 passed. Independent review assigned. Both upstream Git blobs and all 189 permitted glyphs matched. Review the offline generator and distribution notice.

- changes_requested — Round 1 on PR #528. Node 24.0 and 24.1 lack import.meta.main. Both commands can silently skip verification.

- changes_requested — Fix 1 assigned at dc6a7ba. Support the full declared Node 24 range. Exercise generation and stale table detection through the actual CLI in a disposable fixture.

- in_review — PR #528 at 52ed71a. Hosted run 52309136400 passed. Independent review assigned. Fix 1. Check Node 24 CLI compatibility and the stale-file regression. Hosted tests use 24.23.0.

- in_review — APPROVE. Hosted run 52309136400 passed. Round 2 approved. Pinned Spleen 2.3.0 BSD-2-Clause and 189 glyphs verified. CLI regression ran on 24.23.0, with 24.0 APIs checked in the documentation.

- done — PR #528 squash-merged at 5333b2c. Round 2 approved. Pinned Spleen 2.3.0 BSD-2-Clause and 189 glyphs verified. CLI regression ran on 24.23.0, with 24.0 APIs checked in the documentation.
