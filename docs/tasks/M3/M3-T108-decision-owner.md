# M3-T108 Bind decision lineage and atomic settlement to the live worker owner

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T108-decision-owner |
| Base | milestone/M3 |
| Depends on | T78, T84, T102, T107, T112 |
| Requirements | AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Let T92 verify edited actions and select intermediate or final completion without exposing the invocation fence.

## Scope

Private worker invocation guard, its transport and integration tests, T84 gateway probes and docs/agent-invocation-guard.md. No graph or polling logic, no migration or new grants.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Keep T101 requests bound to the exact active T78 owner, job and verified T68 decision. Expose only validated lineage. Use T107 for intermediate success. Require an explicit trusted durable result before final success, and fail closed on a stale remaining-work snapshot. Preserve the distinction between retryable release and job completion. Never accept authority from graph state.
- [ ] Exercise the real guard and gateway, including both decision orders, a sibling that changes status, mixed auth, rollback, cancellation, expired owners, concurrent and outstanding calls, unexpected receipts and lost responses. Preserve T84 commit-only checks, bounded deadlines and credential isolation.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Keep the new leased decision operations in the guard so T92 can work entirely with verified data.

- todo — Also depends on M3-T112. Serialize T78 invocation transport edits after T112.

- in_progress — Bind T101 lineage and T107 settlement under T78. Verify ordering, lost replies and the commit-only gateway without exposing invocation credentials.

- in_review — PR #339 at 7604bf9. Hosted run 51661115110 passed. Independent review assigned. Round 1 checks leased decision lineage, explicit settlement, stale sibling denial and actual gateway probes.

- in_review — APPROVE. Hosted run 51661115110 passed. Round 1 approved. T101 lineage and T107 settlement use the exact active owner. T92 must verify the durable result before selecting settlement.

- done — PR #339 squash-merged at 8898de2. Round 1 approved. T101 lineage and T107 settlement use the exact active owner. T92 must verify the durable result before selecting settlement.
