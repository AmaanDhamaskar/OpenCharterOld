# M4-T31 Keep signing sources within the bounded CI formatting report

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T31-format-coverage |
| Base | milestone/M4 |
| Depends on | none |
| Requirements | ADM-2 |
| Security-sensitive | yes |

## Goal

Make the existing failure-only formatter guidance useful for signing and other source files in a growing checkout. M4-T13 reached a path beyond the current diagnostic scan.

## Scope

Only .github/ci/format-diagnostics.mjs, its focused tests and docs/CI.md. Preserve M2-T98 controls and the existing workflow, including all lint, timeout and security checks. No dependency, formatter, ignore, network, output artifact, CI permissions or product changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Prioritize eligible tracked source code under packages, apps and scripts ahead of historical documentation and ignored data. Bound total work, file sizes, scanned paths, output and subprocess buffers. Ensure the actual signing package is covered with current inventory. Preserve safe path and configuration checks, including plugin and EditorConfig restrictions, and fixed diagnostics without contents or raw errors.
- [ ] When feasible, report several distinct actionable line locations for each file using only safe path, input line number and fixed formatting guidance. Keep the overall report cap. Avoid a cascade of false locations after a single wrap. Preserve lint failure and avoid writing files.
- [ ] Test a signing path beyond 2,000 tracked entries with ignored and historical files first, multiple wrapping or whitespace defects, output limits and redaction. Run the existing safety regressions including symlinks, invalid configuration and unsupported paths. Document bounds and intentional skips.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — M4-T13 exceeded the historic 2,000-path diagnostic window. Preserve all lint checks.

- in_progress — Prioritize active code including signing paths within existing diagnostic bounds. Preserve M2-T98 redaction and all required checks.

- in_review — PR #419 at 45e3886. Hosted run 51995995436 passed. Independent review assigned. Verify bounded diagnostics, safe path selection and redaction, and preserved lint behavior.

- changes_requested — Round 1 on PR #419. Repeated lines beyond the alignment window cause misleading additional formatting locations.

- changes_requested — Fix 1 assigned at 45e3886. Use conservative corroborated alignment or stop after an uncertain wrap. Test one long array followed by a formatted array with repeated values. Retain bounded hints and redaction.

- in_review — PR #419 at 93b657a. Hosted run 52000380457 passed. Independent review assigned. Verify the long wrap regression, redaction and the bounded scan of current sources.

- changes_requested — Round 2 on PR #419. Ignored files inside active roots count against the formatter candidate cap.

- changes_requested — Fix 2 assigned at 93b657a. Bound the ignore scan separately and charge only eligible files to the formatter cap. Test both caps independently with a priority-root ignored directory.

- in_review — PR #419 at e20f4a8. Hosted run 52004871848 passed. Independent review assigned. Check the independent scan and candidate limits, signing coverage, wrapping and redaction.

- in_review — APPROVE. Hosted run 52004871848 passed. Round 3 approved. Bounded scan covers signing sources and keeps ignored paths outside the formatter budget.

- done — PR #419 squash-merged at 4b148c3. Round 3 approved. Bounded scan covers signing sources and keeps ignored paths outside the formatter budget.
