# M3-T34 Detect approaching and missed manual deadlines

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T34-compliance-detector |
| Base | milestone/M3 |
| Depends on | T02, T12 |
| Requirements | AG-3, AG-4, REC-7 |
| Security-sensitive | yes |

## Goal

Calculate deterministic findings for existing open manual obligation occurrences.

## Scope

Internal packages/agent/src/sweeps/compliance and docs/compliance-detection.md. Pure detection only. Reuse current date validation. Leave jurisdictional rule generation to M6.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] T12 supplies the workspace link for the shared core date types and validation.
- [ ] Use explicit current instant, configured jurisdiction time zone and bounded lead interval. Include due today, approaching and overdue states and exclude completed or out-of-scope rows. Preserve the exact occurrence, due date, revision, reviewer role and manual source as untrusted text. Do not infer a legal duty. Keep fact identity stable between equivalent runs.
- [ ] Test local day boundaries, DST, leap days, recurrence occurrences, duplicate events, bad dates or zones, changed deadlines, completed obligations and hostile source text. No model calls, mutations or evidence beyond current scope.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Build the compliance sweep over the M1 tracker.

- todo — T12 supplies the workspace link for the shared core date types and validation.

- in_progress — Implement the internal manual-deadline detector with scoped stable facts, local calendar rules and synthetic tests.

- in_review — PR #260 at 2ad3b28. Hosted run 49678242029 passed. Independent review assigned. Check jurisdictional day boundaries, eligible source projection, fact versions and filtering.

- in_review — APPROVE. Hosted run 49678242029 passed. Round 1 approved. Verified deterministic civil-day deadlines, stable fact keys, exact revisions and untrusted evidence.

- done — PR #260 squash-merged at fae08f5. Round 1 approved. Verified deterministic civil-day deadlines, stable fact keys, exact revisions and untrusted evidence.
