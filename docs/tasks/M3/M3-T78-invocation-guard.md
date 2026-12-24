# M3-T78 Bind graph dispatch to verified database ownership

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T78-invocation-guard |
| Base | milestone/M3 |
| Depends on | T17, T27, T30, T77, T85 |
| Requirements | AG-1, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Connect T27’s exclusive invocation contract to the T77 production checks for the web worker and the poller.

## Scope

Worker private invocation adapter under apps/worker/src/agent, tests and docs/agent-invocation-guard.md. No new database operations, startup changes, provider dispatch or browser routes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Implement T27’s exclusive run ownership with T77. Bind the trusted company, run and interactive session or active job. Verify a committed grant in a separate request before dispatch. Keep tokens private. Honor hard deadlines, cancellation and current authority throughout execution. Refuse ambiguous grants, stale renewals, unverified cleanup and terminal replay. Never run two graph nodes for the same decision after competing resume attempts.
- [ ] Test two independent adapter instances with competing inputs, a paused run, failed append, loss of grant, expiry during a callback, crash recovery, stale owner release and untrusted or rolled-back RPC replies. Verify only the current owner can finalize and resumptions still need T68 approval checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T27 defines and tests the exclusive invocation contract around the graph. T78 binds it to T77 before any worker route or poller can invoke a graph.

- in_progress — Bind the T27 owner to T77 in the private worker. Require independent verification before dispatch and fail closed on uncertain release or finish. Document how to verify the deployment gateway for void acknowledgements.

- in_review — PR #299 at d49f443. Hosted run 51538919549 passed. Independent review assigned. T27 ownership now uses T77. The private guard requires a verified commit-only gateway. T84 tests the disposable deployment.

- changes_requested — Round 1 on PR #299. A slow worker clock could leave dispatch active after database expiry. Fix 1 queued after T85 provides a verified PostgreSQL time sample. T77 currently returns only an absolute expiry.

- changes_requested — Also depends on M3-T85. Fix 1 must consume the timed verification before dispatch and during work. Use independent clocks and delayed replies to prove early cancellation. The same invocation cannot gain time.

- changes_requested — Fix 1 assigned at d49f443. Use T85 verify_agent_invocation_timed before dispatch and on rechecks. Anchor the conservative deadline before each verification, account for fractional time, delays and earlier token expiry, never extend it. Prove safe takeover with independent clocks.

- in_review — PR #299 at 880ec51. Hosted run 51553419275 passed. Independent review assigned. Round 2 checks T85 time sampling, slow clocks, network latency, microsecond timestamps and earlier access token expiry.

- in_review — APPROVE. Hosted run 51553419275 passed. Round 2 approved. T85 server time and the monotonic timer now bound ownership even under clock skew and latency. T84 checks actual commit-only gateway behavior before use.

- done — PR #299 squash-merged at 135d312. Round 2 approved. T85 server time and the monotonic timer now bound ownership even under clock skew and latency. T84 checks actual commit-only gateway behavior before use.
