# M3-T84 Verify graph ownership through the disposable gateway

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T84-invocation-gateway |
| Base | milestone/M3 |
| Depends on | T69, T75, T77, T78, T83 |
| Requirements | AG-1, AG-3, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Check T78’s production transport and the actual PostgREST acknowledgements for both release and finish before the graph routes or poller rely on them.

## Scope

Existing disposable Supabase gateway tests, synthetic fixtures and docs/agent-invocation-guard.md. No production changes, migrations, deployment configuration or external connections.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use real local Auth and RLS, T07 interactive registration and a genuine T83 sweep job and claim. Exercise the actual T78 guard against T77 through the disposable gateway, including an overlapping attempt from another instance, verified ownership, release, reacquisition, terminal finish and rejected replay. Verify the exact committed run, job and slot states independently of RPC acknowledgements.
- [ ] Verify the gateway ignores rollback preferences for successful release and finish under the documented commit-only configuration with separate synthetic invocations. Check job-backed and interactive paths. Keep deployment opt-in separate. If a real transport mismatch is found, isolate it for a separate task before enabling the route.
- [ ] Demonstrate execution under hosted CI alongside the existing browser and gateway checks. Keep local roles, session and lease material in memory, never in command arguments, URLs, logs or diagnostics. No real data or remote database operations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T77 release and finish return no body. Confirm both the actual gateway response and durable state under T78 in the isolated stack.

- in_progress — Verify the real T78 guard and committed T77 state for interactive and job-backed release and finish, including rollback preferences. Keep the test local to the disposable gateway.

- in_review — PR #309 at 1842379. Hosted run 51564623543 passed. Independent review assigned. Verify disposable credentials, actual guard calls, independent state checks and ignored rollback preferences.

- in_review — APPROVE. Hosted run 51564623543 passed. Round 1 approved. Four independent rollback-preference probes and both production guard paths confirmed durable outcomes. Verify each deployment before opting in.

- done — PR #309 squash-merged at 70a749d. Round 1 approved. Four independent rollback-preference probes and both production guard paths confirmed durable outcomes. Verify each deployment before opting in.
