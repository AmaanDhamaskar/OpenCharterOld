# M3-T72 Coalesce relevant workspace changes into targeted sweeps

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T72-sweep-events |
| Base | milestone/M3 |
| Depends on | T31 |
| Requirements | AG-3, AG-6, AG-9, AG-10, ROLE-4 |
| Security-sensitive | yes |

## Goal

Initiate bounded record-integrity and Compliance checks when eligible sources change.

## Scope

Migration 04750, rollback tests and docs/sweep-events.md. Use the T31 scheduling and T71 enrollment contracts. No model calls or finding writes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Hook eligible Equity postings, evidence and obligation changes transactionally. Keep only scoped content-free target references. Exclude privileged and sealed sources. Maintain tenant, workspace and enrollment restrictions even when a source changes eligibility.
- [ ] Handle duplicate events, rollback, changes during a running sweep and overlap with due ticks without duplicate effects or lost work. Bound any backlog. Exercise real source changes, pause, re-enrollment, revoked grants, cross-company isolation and every role and operation on new storage.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate event handling from periodic ticks and keep all target metadata tenant-scoped.

- in_progress — Use migration 04750 and the private T83 producer. Preserve T71 lock order, coalesce under a bounded durable reference and account for changes while a tick is pending or running.

- in_review — PR #308 at 215d8b6. Hosted run 51559228784 passed. Independent review assigned. Review trigger eligibility, T71 lock order, coalescing, exclusion of privileged sources and all RLS denials.

- changes_requested — Round 1 on PR #308. Guest role missing from new RLS tests.

- changes_requested — Fix 1 assigned at 215d8b6. Add a genuinely unaffiliated invited guest and exercise all four operations on both tables. Retain separate outsider and cross-tenant coverage.

- in_review — PR #308 at 240a888. Hosted run 51563193137 passed. Independent review assigned. Round 2 verifies invited guest role denials and the complete transactional event migration.

- in_review — APPROVE. Hosted run 51563193137 passed. Round 2 approved. Migration 04750 coalesces up to 16 eligible references per enrollment, then scans the scope. Invited guest denials verified. M4 must exclude newly sealed sources at admission and read.

- done — PR #308 squash-merged at 4eefe11. Round 2 approved. Migration 04750 coalesces up to 16 eligible references per enrollment, then scans the scope. Invited guest denials verified. M4 must exclude newly sealed sources at admission and read.
