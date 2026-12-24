# M3-T32 Deduplicate findings and preserve dismissals

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T32-agent-findings |
| Base | milestone/M3 |
| Depends on | T31, T72, T33, T34 |
| Requirements | AG-3, AG-4, AG-9, ROLE-4 |
| Security-sensitive | yes |

## Goal

Keep each actionable set of facts in one workspace finding, retaining dismissals until material facts change.

## Scope

Migration 04800, database tests and docs/agent-findings.md. Storage and service-only deduplication, filing and receipt lookup only. No detector or presentation implementation.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Bind the exact active sweep job, lease, grant, enrollment, run, typed workspace, current source fact identity and version and eligible evidence to a stable finding. Support T33 and T34. Store severity, deadline where known and a safe proposed step. Keep wording, timestamps and model output out of material identity. Reject withdrawn, stale, privileged and out-of-scope evidence.
- [ ] Provide narrow worker deduplication and filing operations with independently verifiable receipts. Audit changes. Exercise duplicate upserts, preserved exact dismissals, material changes, historical backfill, wrong tenant or workspace, lost authority and every role and operation under RLS. Use isolated test fixtures for preexisting dismissals. No public access or path to approve or complete actions.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Give inboxes stable, source-backed rows.

- todo — Also depends on M3-T72. Separate event handling from periodic ticks and keep all target metadata tenant-scoped.

- todo — T32 owns storage and service writes. T89 owns listing and dismissal. T90 exercises the concurrency cases.

- in_progress — Use T33 and T34 source identities and protect filing with exact T83 job and enrollment authority. Test all roles including invited guests. Leave user operations to T89 and concurrent transactions to T90.

- in_review — PR #310 at fae9065. Hosted run 51568626170 passed. Independent review assigned. Check current evidence and version identity with both detectors, lease and target permissions, and RLS on the three private tables.

- changes_requested — Round 1 on PR #310. A title-only revision must preserve dismissal. Verify exact supported Equity term shapes and bind citations to the asserted field. Split encrypted evidence checks into T95.

- changes_requested — Fix 1 assigned at fae9065. Keep exact T34 freshness and preserve dismissal for a title-only change in preview and filing. Validate T33 supported OCF fields and current ordered affirmative receipt metadata with negative tests. Field labels and quotes inside ciphertext are verified in T95 before T35 or T37 can file. Document that boundary.

- in_review — PR #310 at ea43e72. Hosted run 51575253900 passed. Independent review assigned. Round 2 verifies source freshness apart from material identity and SQL validation of ledger fields and citations. T95 verifies encrypted field labels before worker filing.

- in_review — APPROVE. Hosted run 51575253900 passed. Round 2 approved. Migration 04800 separates current source revision from material deadline, checks supported ledger fields and binds receipts to the active attempt. T95 verifies encrypted citations before filing.

- done — PR #310 squash-merged at aa2fe20. Round 2 approved. Migration 04800 separates current source revision from material deadline, checks supported ledger fields and binds receipts to the active attempt. T95 verifies encrypted citations before filing.
