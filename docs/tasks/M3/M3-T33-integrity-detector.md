# M3-T33 Detect incomplete or conflicting security evidence

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T33-integrity-detector |
| Base | milestone/M3 |
| Depends on | T23, T24 |
| Requirements | AG-3, AG-4, EQ-5, EQ-8 |
| Security-sensitive | yes |

## Goal

Identify missing consents, unsigned instruments and conflicts between posted securities and reviewed document evidence.

## Scope

Internal packages/agent/src/sweeps/integrity and docs/integrity-detection.md. Pure detection and tests. Use existing Equity and vault contracts without new arithmetic.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Inspect the complete authorized revision, exact evidence versions and confirmed fields only. Emit typed, deterministic, source-linked facts with severity and a review step. Distinguish missing signature evidence from verified unsigned status. Treat absent, inaccessible and stale records safely. Support complete scans and targeted reruns with bounded results.
- [ ] Exercise synthetic missing approvals, mismatched instrument terms, unavailable and unsigned evidence, multiple matching records, duplicates, stale revisions, privilege and prompt injection. No model calls, untrusted legal advice, record mutations or privilege inference.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Reconcile only facts that a reviewer can verify.

- in_progress — Use authorized Equity and vault evidence and the T34 detector conventions. Distinguish missing evidence from confirmed unsigned instruments without extrapolating beyond current reviewed facts.

- in_progress — Executor resumed on PR #270 at 69384a5 after the workspace interruption. Verify hosted checks before independent review.

- in_review — PR #270 at 69384a5. Hosted run 49691322954 passed. Independent review assigned. Verify authorized revision and evidence matching, signature distinctions, denial paths and source citations.

- changes_requested — Round 1 on PR #270. Purchase amount label matching differs from the vault extractor.

- changes_requested — Fix 1 assigned at 69384a5. Match the extractor whitespace and page separators. Test confirmed amounts with an audited receipt, preserve rejection of generic labels and clarify skipped comparisons.

- in_review — PR #270 at 60eaa85. Hosted run 49694577109 passed. Independent review assigned. Round 2 verifies purchase amount extraction against whitespace and Unicode separators.

- in_review — APPROVE. Hosted run 49694577109 passed. Round 2 approved. Confirmed a one-cent difference with exact arithmetic and matched vault separators without counting generic Amount labels.

- done — PR #270 squash-merged at c8bf573. Round 2 approved. Confirmed a one-cent difference with exact arithmetic and matched vault separators without counting generic Amount labels.
