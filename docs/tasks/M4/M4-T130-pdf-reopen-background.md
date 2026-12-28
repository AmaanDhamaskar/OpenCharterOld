# M4-T130 Reopen a persisted normalized PDF under the closed background profile

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T130-pdf-reopen-background |
| Base | milestone/M4 |
| Depends on | T39, T47, T48, T50, T83, T84, T85 |
| Requirements | SIG-1, SIG-3, SIG-5, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Independently check the structure and raster of an existing T84 normalized rendition after the original writer context is gone. Preserve its exact bytes for later field and candidate checks.

## Scope

Internal browser-compatible reader and tests under packages/signing/src/pdf/ and docs/signing-normalized.md. Reuse the strict T84 profile and T50 bounded stream logic where applicable. No new dependency, public API, rendering, content release, mark generation or changes to the original T84 and T85 trust requirements.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Check a bounded owned snapshot of a normalized PDF with T39, T47 and T48. Require T83's exact flat tree, single revision, upright boxes, fresh object roles, direct lengths, page-local background and canonical drawing instructions derived independently from measured physical dimensions. Resolve and account for every object, reference and stream. Preserve all existing T84 comparisons against the actual writer and admitted source.
- [ ] Validate the bounded RGB Flate stream for each page, including exact dimensions, decoded size, complete input consumption and cumulative work before allocation. Check the fractional edge policy and process one page at a time. Apply normalized T29 and T48 limits, allowing up to 48,000,000 RGB bytes per page without increasing T50 source limits. Return immutable measured facts and safe access to the exact background evidence for later verification. Reject cancellation, mismatches or limits without partial output. Keep private data out of errors. This structural proof cannot prove artifact identity or register a new trusted set for field mapping.
- [ ] Test real T84 output with multiple pages, offset crops, rotations and fractional edges. Exercise incorrect geometry, altered drawing instructions, extra or shared objects, broken lengths, malformed and surplus stream data, incorrect pixel counts, caller mutation, limits and cancellation. Document separate T71 and T79 authentication and exact byte comparisons needed before use, including in sealed browsers.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Reopen persisted renditions before implementing later preview and candidate verification.

- in_progress — Recheck persisted T84 normalized PDFs without relying on writer state. Preserve the independent T71 and T79 requirements.

- in_review — PR #527 at 3826c06. Hosted run 52294851416 passed. Independent review assigned. Review T83 structural profile and T84 writer comparison, including fractional edges and unchanged T50 limits.

- in_review — APPROVE. Hosted run 52294851416 passed. Round 1 approved. Reopen T83 backgrounds under T29 and T48 budgets. T144 and T145 cover authenticated use. Packaged decoder qualification remains required.

- done — PR #527 squash-merged at a8861e9. Round 1 approved. Reopen T83 backgrounds under T29 and T48 budgets. T144 and T145 cover authenticated use. Packaged decoder qualification remains required.
