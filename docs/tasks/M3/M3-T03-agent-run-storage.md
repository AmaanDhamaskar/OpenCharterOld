# M3-T03 Protect the company-scoped agent run registry

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T03-agent-run-storage |
| Base | milestone/M3 |
| Depends on | none |
| Requirements | AG-1, AG-3, AG-6, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Establish a private, tenant-bound agent_runs registry for interactive sessions and scheduled record-integrity and Compliance runs.

## Scope

One new 20261201003900 migration, its supabase/tests coverage, database test registration if needed and docs/agent-runs.md. Storage and constraints only. No public RPC, polling, messages, billing logic or effects.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Store a server-issued run ID, company, workspace, run kind, actor and exact grant identity and version, creation time, bounded execution state and per-run usage and cost counters in exact units. Constrain values and valid workspace and kind combinations. Bind tenant relationships with database constraints and keep the grant snapshot immutable across revocation. Keep input, output, checkpoint content, secrets and free-form errors out of this table.
- [ ] Enable RLS, explicitly restrict every operation and grant, and require narrow trusted routines for later access. Exercise every database role and all four operations with actual positive owner setup, denial and cross-company cases. Test invalid bindings, immutability, usage bounds and metadata integrity. Use rollback-only tests and the disposable CI database. Document assumptions, indexes and later transition requirements.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Reserve migration 03900 and keep the registry inaccessible until scoped routines exist.

- in_progress — Assigned migration 03900 exclusively. Verify tenant constraints, storage integrity and every role and operation with rollback.

- in_review — PR #248 at 031b5e4. Hosted run 49651534755 passed. Independent review assigned. Review migration 03900, private registry grants, snapshot integrity and every role and operation.

- changes_requested — Round 1 on PR #248. The registry retention trigger for statement operations lacks a regression test.

- changes_requested — Fix 1 assigned at 031b5e4. The owner prohibits executing TRUNCATE. Assert exact live catalog bindings for the enabled BEFORE STATEMENT trigger, and exercise the same unconditional rejection function safely at statement level. Verify SQLSTATE 55000 and retained fixtures.

- in_review — PR #248 at f732977. Hosted run 49655689587 passed. Independent review assigned. Round 2 checks catalog assertions and safe statement-level retention coverage.

- in_review — PR #248 at f732977. Independent round 2 reassigned after workspace restart. Verify statement guard coverage without issuing TRUNCATE.

- in_review — APPROVE. Hosted run 49655689587 passed. Round 2 approved. Verified private registry RLS, immutable grant snapshots and the live history trigger with a harmless statement probe.

- done — PR #248 squash-merged at 73e146a. Round 2 approved. Verified private registry RLS, immutable grant snapshots and the live history trigger with a harmless statement probe.
