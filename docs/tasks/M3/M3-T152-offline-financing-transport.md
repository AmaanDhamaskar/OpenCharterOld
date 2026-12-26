# M3-T152 Bind offline-only financing to isolated HTTPS

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T152-offline-financing-transport |
| Base | milestone/M3 |
| Depends on | T150, T151 |
| Requirements | AG-2, EQ-14, EQ-16, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Finish the financing entry checks from [audit 4](../../reviews/M3-security.md) for standalone deployments. No question request should reuse an unverified HTTPS connection after TLS settings are restored.

## Scope

apps/web/lib/agent/workspace-entry.ts, directly related server-only financing question bindings, proxy, page and action tests, docs/agent-page-access.md. No changes to Core, the ordinary standalone simulator, unrelated pages, worker or schema.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T151's standalone verified client only for server-selected offline-only financing. Cover proxy refresh, layout, page, proposed inputs, reauthorization and confirmation including all ledger reads. Keep existing deadlines, refusal on unsafe TLS, scoped session, cookie behavior and the existing strict T144 Agent transport. Never route an Agent operation through this client.
- [ ] Replace ordinary transport expectations on this offline-only route with verified controls. Exercise safe offline-only use without procfs, unsafe diagnostics, disabled TLS and changed settings after awaits. Check forged Agent requests stay refused. Retain independent standalone Equity and the Agent-capable financing browser flow.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Follow T150 and T151 to isolate standalone HTTPS and keep offline-only mode available without procfs.

- in_progress — Bind the standalone verified transport to offline-only financing, with missing procfs and unsafe diagnostics tests.

- in_review — PR #397 at 299d831. Hosted run 51920363591 passed. Independent review assigned. Verify standalone transport through the proxy, membership, authorization and ledger reads without weakening the strict Agent path.

- in_review — APPROVE. Hosted run 51920363591 passed. Round 1 approved. Verified offline-only Auth and ledger requests with and without procfs. Browser simulation produced zero ledger writes.

- done — PR #397 squash-merged at b2a8c17. Round 1 approved. Verified offline-only Auth and ledger requests with and without procfs. Browser simulation produced zero ledger writes.
