# M4-T173 Resolve only the pending start for the credential worker

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T173-signing-start-projection |
| Base | milestone/M4 |
| Depends on | T87, T88, T120, T155, T156, T162, T163, T172 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Supply the T172 worker with one live binding hint that can select the landing family and authenticate the redeem request before credential lookup.

## Scope

One invoker-only function migration 20261201005600 under supabase/migrations/, tests under supabase/tests/ and scripts/db/ plus docs/signing-guest-start.md. No new tables or grants, credential joins, effects, browser projections or deployment.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require the independently configured company, origin, active generation and exact selector. Use one bounded read of the unassigned T156 row with fresh database time. Project exactly T172's private fields including the family, times and keyed verifiers required for T155. Require initial generations, full time bounds and a closed shape. Return a fixed denial for unavailable or expired starts. Do not lock the flow, touch any invitation or change any state.
- [ ] Test live signer and viewer, same UUID in another company, crossed origin and generation, post-conversion, expiry and retirement. Check fixed T87 diagnostics, function metadata, tenant scoping and effective access denials. Prove a stale hint cannot replace a later locked check using the disposable T163 fixtures. Document future authenticated role restrictions and checked driver binding.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Resolve the unassigned proof hint before T162 locks the authorized scope.

- todo — Keep the hint documentation with T156 pending storage, separate from T176 issue and response handling.

- in_progress — Migration 05600 assigned. Supply exactly the pending T156 projection for the T172 worker before any invitation lookup.

- in_review — PR #570 at 7a67b79. Hosted run 52499650685 passed. Independent review assigned. Review nonlocking tenant-scoped hints and the T163 stale-hint race.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #570. Missing coverage of fixed 40001 contention diagnostics.

- changes_requested — Fix 1 assigned at 7a67b79. Prove a relation lock timeout maps to the exact data-free contention result in the disposable two-session harness.

- in_review — PR #570 at 31df986. Hosted run 52506521792 passed. Independent review assigned. Round 2 checks the fixed contention diagnostics under a real relation lock.

- in_review — APPROVE. Round 2 on PR #570. Round 2 approved. Pending start only, with fixed contention diagnostics and locked conversion recheck.

- done — PR #570 squash-merged at cfae7c8. Round 2 approved. Pending start only, with fixed contention diagnostics and locked conversion recheck.
