# M4-T159 Verify concurrent guest starts at the company limits

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | todo |
| Branch | task/M4-T159-signing-guest-start-race |
| Base | milestone/M4 |
| Depends on | T88, T93, T120, T137, T155, T156 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Prove the T156 live and retained caps and post-lock deadline checks under real contention before using the guest start in a redemption.

## Scope

Extend the network-free disposable PostgreSQL harness under scripts/db/, focused isolated cases in supabase/tests/isolated/ if needed, one workspace step in .github/workflows/verify.yml and docs/signing-guest-start.md. Use T93 and the real migrations through T156. No migrations, persistent grants, application code, service connection or real credentials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use independent Read Committed sessions with deterministic synchronization. Verify the actual blocker with pg_blocking_pids before releasing it. Race two T155-shaped starts for the last live slot. Prove one winner upon commit, available capacity upon rollback and independence across companies. Check a pending start whose expiry passes during the wait and confirm the exact fixed denial and no inserted row.
- [ ] Prove competing start and bounded retirement near the retained limit observe committed state after waiting. Check rollback, earliest-expiry ordering, no deletion of a live start, and no change to another company. Verify exact counts and errors without printing private data. Avoid wall-clock sleeps for ordering and avoid production clock overrides.
- [ ] Run automatically with the hosted workspace suite. Bound waits and runtime, ensure teardown on success and failure, and retain all existing CI checks. Explain what the privileged race harness proves and what still requires authenticated broker, worker and non-bypass role qualification.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Race creation and retirement on isolated PostgreSQL before guest integration.
