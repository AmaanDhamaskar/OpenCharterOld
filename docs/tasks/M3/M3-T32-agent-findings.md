# M3-T32 Deduplicate findings and preserve dismissals

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | todo |
| Branch | task/M3-T32-agent-findings |
| Base | milestone/M3 |
| Depends on | T31, T72 |
| Requirements | AG-3, AG-4, AG-9, ROLE-4 |
| Security-sensitive | yes |

## Goal

Keep each actionable set of facts in one workspace finding, retaining dismissals until material facts change.

## Scope

Migration 04800, database tests and docs/agent-findings.md. Storage and scoped operations only. No detector or presentation implementation.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Bind typed workspace, source fact identity and version, run and evidence to a stable finding. Persist deadline where known, severity and safe proposed step. Keep wording, timestamps and model output out of material identity. Verify scoped, current and nonprivileged source access before returning evidence. Bound listing, use stable pagination and audit changes.
- [ ] Prove RLS for every role and operation, duplicate and concurrent upserts, unchanged facts after dismissal, changed facts, race with dismissal, historical backfill, wrong workspace and withdrawn evidence. Only authorized users can dismiss. A sweep cannot approve or complete any action.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Give inboxes stable, source-backed rows.

- todo — Also depends on M3-T72. Separate event handling from periodic ticks and keep all target metadata tenant-scoped.
