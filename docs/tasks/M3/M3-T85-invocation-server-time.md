# M3-T85 Return PostgreSQL time with verified invocation ownership

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T85-invocation-server-time |
| Base | milestone/M3 |
| Depends on | T77, T83 |
| Requirements | AG-1, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Provide a trusted remaining lifetime for T78 when the worker and database clocks disagree. Keep the existing T77 acquisition and verification contract usable for other callers.

## Scope

Migration 04670, rollback tests and docs/agent-invocations.md. No worker code or changes to T77 entry point behavior, enrollment authority, expiry calculation or session privileges.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Expose a narrow service-only verification RPC that delegates to T77 for the exact live owner, returns the same tenant, run, job, invocation ID and deadline with a fresh PostgreSQL clock_timestamp() sample in the same response, and fails closed if the deadline has passed by sampling time. Never return session or fence material. Keep the normal authorization and lock checks on both interactive and job paths.
- [ ] Verify the actual time sample falls between database measurements and precedes expiry on both paths. Prove no renewal, cross-tenant and stale owner denial, revoked authority and lease or enrollment loss, and denial for all nonworker roles. Preserve all existing verification, approval and execution tests.
- [ ] Document T78 consumption using a conservative monotonic deadline anchored before sending the verification, including precision rounding, network delay, the earlier session or job deadline and rejection of malformed or exhausted lifetimes. A new sample may only shorten the worker deadline.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T78 round 1 found that worker clock lag could let callbacks continue after the database reclaimed ownership. T77 returns an absolute expiry without server time.

- in_progress — Add a timed worker-only T77 verification RPC in migration 04670. Exercise both interactive and job authority and prove that repeated checks cannot extend the expiry.

- in_review — PR #303 at 2eb752e. Hosted run 51544239717 passed. Independent review assigned. Migration 04670 exposes a database clock sample after T77 checks. T78 fix 1 will consume the timed response.

- changes_requested — Round 1 on PR #303. The old expiry test fails inside T77 and cannot detect a missing T85 guard.

- changes_requested — Fix 1 assigned at 2eb752e. Exercise the post-verification expiry guard independently under rollback. Keep actual T77 checks and the production path intact. Avoid timing-sensitive sleeps.

- in_review — PR #303 at 0e5a80e. Hosted run 51548374999 passed. Independent review assigned. Round 2 covers expiry exactly at the post-verification database clock sample with T77 running on its normal clock.

- in_review — APPROVE. Hosted run 51548374999 passed. Round 2 approved. Migration 04670 returns PostgreSQL time under the T77 lock. Controlled rollback test proves denial exactly at expiry after T77 accepts the live owner.

- done — PR #303 squash-merged at 94b1112. Round 2 approved. Migration 04670 returns PostgreSQL time under the T77 lock. Controlled rollback test proves denial exactly at expiry after T77 accepts the live owner.
