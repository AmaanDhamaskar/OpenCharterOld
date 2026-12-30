# M4-T207 Revoke the verified guest session on confirmed logout

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T207-signing-session-logout |
| Base | milestone/M4 |
| Depends on | T36, T87, T88, T113, T120, T174, T189, T192, T195, T197, T198, T206 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Let a verified guest sign out without affecting another guest tab or workspace membership.

## Scope

Private invoker migration 20261201005710. Use supabase/migrations/, supabase/tests/ and scripts/db/ on the network-free disposable PostgreSQL harness. Document the contract in docs/signing-verified-flow.md. Preserve T87 fixed diagnostics. No new table, activation, production grants, service calls, public functions, browser changes or access to artifacts.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T206 for the session-logout command and the original worker login. Require the T189 verified proof verdict bound to the exact projection, operation and same live transaction under lock. Reject any crossed selector, operation, stage or command. Recheck current scope and deadline before revocation. Keep browser credentials and proofs outside SQL.
- [ ] Revoke only that T36 session. Verify pending and retained authority, verification admission and unfinished mail cannot grant further effects. Preserve the consumed challenge, invitation, T112 and T197 history and existing audit. Keep any required journal change atomic. Return a bounded private result only. Rollback or lost commit cannot justify clearing cookies.
- [ ] Exercise both families with real committed fixtures, replay, a second flow, wrong verdict, changed authority, rollback, expiry while waiting and concurrent operations. Check subsequent T206 use fails after committed revocation and independent flows still work. Document cookie and broker responsibilities.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Serialize verified logout with all other uses of the same session.

- in_progress — Commit revocation for the precise guest session under T206 locks and prove rollback, historical retirement and concurrent use outcomes in 05710.

- in_review — PR #609 at e529bf6. Hosted run 52720961298 passed. Independent review assigned. Check the exact session and transaction, rollback, races and historical retirement.

- in_review — APPROVE. Round 1 on PR #609. Round 1 approved. Private 05710 logout preserves independent flows. Add a same-company second session to the worker integration suite.

- done — PR #609 squash-merged at 32564d6. Round 1 approved. Private 05710 logout preserves independent flows. Add a same-company second session to the worker integration suite.
