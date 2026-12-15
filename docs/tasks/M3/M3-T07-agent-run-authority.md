# M3-T07 Bind run creation and lookup to live authority

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T07-agent-run-authority |
| Base | milestone/M3 |
| Depends on | T02, T03 |
| Requirements | AG-1, AG-3, AG-6, AG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Create or recover one exact interactive run only for the signed-in actor and one authorized workspace. Establish a reusable live authority check.

## Scope

Migration 04000, database tests, registration and docs/agent-run-authority.md. No service-side approval, action, payload or billing work.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Persist the exact T02 task with the run. Never let an interactive read run become a proposal run on resume. Enforce workspace, kind and task compatibility under the current grant. Test task substitution and reuse after revocation.
- [ ] Use narrow RPCs, explicit company and actor binding, verified current nonanonymous session, active Auth account, role and exact membership identity and version. Match the core grant matrix. Resolve the actor from Auth. Serialize with grant changes, check again under locks and reject stale grants on every lookup. No run handle acts as a bearer credential.
- [ ] Support bounded idempotent retries with mismatched parameters denied. Prevent fabricated sweep or provider state, malicious schema lookup paths, cross-tenant and cross-user access and direct writes. Test every role, rollback, revoke and restore, blocked accounts and wrong workspaces. Return minimal typed metadata only.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Follow registry storage with authenticated run ownership.

- todo — Persist the exact T02 task with the run. Never let an interactive read run become a proposal run on resume. Enforce workspace, kind and task compatibility under the current grant. Test task substitution and reuse after revocation.

- in_progress — Assigned migration 04000 exclusively. Bind each run to its exact task, workspace and live nonanonymous user grant and test denial and recovery.

- in_review — PR #253 at 922909a. Hosted run 49662869017 passed. Independent review assigned. Review recorded task and membership binding, live Auth checks and retry behavior.

- changes_requested — Round 1 on PR #253. Run creation locks membership before company, reversing the existing grant change order and risking a deadlock.

- changes_requested — Fix 1 assigned at 922909a. Take the company lock before the membership lock, keep exact authority checks and add a synchronized two-session regression. Scope includes the isolated scripts/db test and required CI registration.

- in_review — PR #253 at fe352de. Hosted run 49666647237 passed. Independent review assigned. Round 2 checks company-first lock order, live grant enforcement and the concurrency test.

- in_review — APPROVE. Hosted run 49666647237 passed. Round 2 approved. Verified live grant, tenant, session and retry checks and the synchronized revocation regression.

- done — PR #253 squash-merged at c5af9c5. Round 2 approved. Verified live grant, tenant, session and retry checks and the synchronized revocation regression.
