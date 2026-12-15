# M3-T08 Persist immutable encrypted run events and checkpoints

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T08-agent-history |
| Base | milestone/M3 |
| Depends on | T04, T07 |
| Requirements | AG-1, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Store a replayable sequence of encrypted agent inputs, tool exchanges, outputs and resumable graph snapshots.

## Scope

Migration 04100, database tests, test registration and docs/agent-history.md. Use the T04 encryption context. Keep all content private to trusted routines. No model calls or checkpoint deserialization.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Require company and run binding, monotone sequence, unique payload ID, typed purpose, valid bounded envelope structure and immutable actor and timestamp. Enforce tenant-qualified references. Store no plaintext or bearer token. Authorize append and bounded reads with current run checks and restrict worker operations and retries to exact bindings.
- [ ] Verify RLS and every role and operation, wrong tenant or run, invalid envelope, out-of-order, duplicate and conflicting append, terminal run and revoked authority. Protect events from overwrite and deletion. Document replay order, retry semantics, maximum size and private read boundary.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — The audit trail and graph must survive restarts without plaintext storage.

- in_progress — Migration 04100 assigned exclusively. Store immutable run history and checkpoints with current authority, tenant binding and exact retry checks.

- in_review — PR #257 at b939853. Hosted run 49671163369 passed. Independent review assigned. Check append-only storage, tenant and actor binding, envelope validation and bounded authorized replay. T55 covers job authority.

- changes_requested — Round 1 on PR #257. Concurrent exact retries need a synchronized two-session regression.

- changes_requested — Fix 1 assigned at b939853. Prove a blocked overlapping append returns the original receipt and stores just one event. Extend the existing scripts/db/agent_run_authority_race.sh and its CI step to include migration 04100 and continue checking approved revocation against the shared authority helper.

- in_review — PR #257 at b71c1d1. Hosted run 49674493722 passed. Independent review assigned. Round 2 checks the synchronized duplicate append and grant revocation races at migration 04100.

- in_review — APPROVE. Hosted run 49674493722 passed. Round 2 approved. Verified immutable encrypted history, scoped worker reads and one event on overlapping exact retries. T55 covers background jobs.

- done — PR #257 squash-merged at f3bdd14. Round 2 approved. Verified immutable encrypted history, scoped worker reads and one event on overlapping exact retries. T55 covers background jobs.
