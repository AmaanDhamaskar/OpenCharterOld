# M3-T70 Stabilize the holdings history navigation check

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T70-holdings-history-navigation |
| Base | milestone/M3 |
| Depends on | none |
| Requirements | EQ-10 |
| Security-sensitive | yes |

## Goal

Make the authenticated Chromium regression for clearing private holdings on browser history navigation deterministic during milestone verification.

## Scope

Only apps/web/e2e/equity-history.equity.spec.ts, its focused test helpers if necessary and related test documentation. No product, worker, gateway, permissions, timeout or workflow changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] At the persisted holdings check, avoid requiring the departing JavaScript execution context to survive Back. Reliably observe the exact navigation and fresh request, with bounded cleanup for failed waits. Preserve assertions for actual persisted restoration, private data absent before reauthorization, switched identities, revoked mapping and correct results. No broad error suppression, arbitrary sleeps, weaker checks, skips or extra retries.
- [ ] Reproduce or verify the reported failure from the named synthetic CI runs and exercise the repaired test through hosted verification. Have the fresh reviewer repeat the integrated check. Keep the fixture loopback-only and diagnostics free of private values.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Runs 49704141062 and 49711242237 both failed at the persisted holdings test line 536 when navigation destroyed the context of page.evaluate. The first later passed unchanged. Isolate this repeated browser failure before M3 exit.

- in_progress — Stabilize browser Back in the holdings privacy regression, preserving all access and BFCache assertions. PR #284 passed on an unchanged rerun.

- in_review — PR #286 at fb16c82. Hosted run 49714910175 passed. Independent review assigned. Round 1 repeats the real Chromium Back case with full privacy coverage.

- in_review — APPROVE. Hosted run 49714910175 passed. Round 1 approved. Exact browser history traversal passed twice, preserving persisted private holdings and access-change assertions.

- done — PR #286 squash-merged at 58de9c8. Round 1 approved. Exact browser history traversal passed twice, preserving persisted private holdings and access-change assertions.
