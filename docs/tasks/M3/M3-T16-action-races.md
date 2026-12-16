# M3-T16 Prove the action boundary under competing transactions

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T16-action-races |
| Base | milestone/M3 |
| Depends on | T15 |
| Requirements | AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Verify execution cannot race rejection, revocation or a second worker into an unauthorized or repeated effect.

## Scope

Isolated database concurrency test scripts and CI registration alongside existing holder race coverage plus docs/agent-races.md. No production changes.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Use the disposable Supabase PostgreSQL image with real migrations, safe synthetic fixtures, independently synchronized sessions and hard timeouts. Prove two execution attempts produce a single closure, one completion event and one execution receipt. Revoke the approver under contention and ensure the losing execution observes changed authority. Exercise an expiry while waiting for the lock and a competing human close.
- [ ] No remote connection, credentials or payload logging. Check cleanup and failure paths. Add regression coverage to the ordinary hosted verification job without weakening existing tests.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Validate exactly-once behavior beyond single-transaction tests.

- in_progress — Prove T15 exactly-once closure, human competition and revocation and expiry under real lock waits. Own the isolated concurrency harness and CI registration. No migration or production change.

- in_review — PR #284 at 9e5d2b8. Hosted run 49711242237 passed. Independent review assigned. Round 1 checks real competition, rollback, expiry and revocation. The unchanged rerun passed including the T70 browser case.

- in_review — APPROVE. Hosted run 49711242237 passed. Round 1 approved. Competing workers committed one closure and receipt. Rejection, expiry and revocation blocked execution. T67 to document GNU timeout.

- done — PR #284 squash-merged at b376658. Round 1 approved. Competing workers committed one closure and receipt. Rejection, expiry and revocation blocked execution. T67 to document GNU timeout.
