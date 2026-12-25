# M3-T122 Resolve the Vault key under the exact leased journal authority

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T122-leased-journal-keys |
| Base | milestone/M3 |
| Depends on | T38, T120, T121 |
| Requirements | AG-3, AG-4, AG-5, AG-6, AG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Replace the poller's denied table lookup with T121 under verified T55 authority for sweeps and decision continuation.

## Scope

Private worker job guard, journal, poller and bound runner adapters, related tests, disposable gateway probes alongside scripts/auth-browser-invocations.mts, docs/leased-journal.md and docs/agent-polling.md. Remove any unused direct agent key lookup. No changes to database permissions, UI or workflow.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the verified company, run and exact job journal credentials to resolve the existing wrapped key under T121. Use existing signing helpers to generate and wrap a candidate only when needed. Recheck ownership before decryption and after waits. Verify exact identifiers, strict wire representation and rollback behavior. Support exact integral JSONB version fields such as 1.0 on wrapped keys while rejecting rounded fractions. Match T120's bounded capacity for both JSONB versions at full PostgreSQL scale. Clear owned key material. No extra configuration or parallel key store.
- [ ] Verify the real leased path through the disposable gateway, including a sweep without a pre-existing key, independent durable key and journal confirmation and denial on stale ownership. Test both workers, cross-tenant replies, revocation, wrong fence or decision, malformed replies and key re-use. Ensure both scheduled runs and decision recovery use the same company key as Vault and T120.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The T38 poller shares T40's denied direct key lookup. Bind background access separately and serialize worker changes after T120.

- todo — Reuse T120 key version checks on the leased RPC. Keep journal event integers canonical.

- todo — Test the full-scale T120 receipt through the leased worker path without broadening other response limits.

- in_progress — Bind the poller to T121 leased key receipts. Reuse T120 exact decoding and verify both worker paths through the gateway.

- in_review — PR #364 at 356686d. Hosted run 51739281546 passed. Independent review assigned. Check full-scale keys on the leased path. T129 covers the distinct T112 review receipt decoder.

- in_review — APPROVE. Hosted run 51739281546 passed. Round 1 approved. Verified leased initialization, independent journal confirmation and encrypted decision recovery. T129 tracks the distinct Equity review decoder.

- done — PR #364 squash-merged at d6fabb3. Round 1 approved. Verified leased initialization, independent journal confirmation and encrypted decision recovery. T129 tracks the distinct Equity review decoder.
