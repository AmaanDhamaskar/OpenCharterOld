# M3-T132 List the initiating user’s interactive runs in the web server

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T132-history-discovery |
| Base | milestone/M3 |
| Depends on | T82, T105 |
| Requirements | AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Provide a server-only, paginated T105 run list for T50 and a reusable current viewer and grant check for its detail requests.

## Scope

apps/web/lib/agent/history/discovery modules, focused tests and docs/agent-history-discovery.md. Use existing authenticated server and scoped RPC patterns. No UI, worker detail transport, public endpoints, service role, shared API or database changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the current verified session and selected company. Check the exact workspace grant through the T82 helpers. Invoke list_agent_history_runs as the authenticated user. Confirm the same live session, actor, company, grant and expiry after waits. Support verifying authority for an exact interactive task before and after a later T131 detail lookup. Do not treat selectors or list entries as read authority.
- [ ] Validate inputs, rows and pagination strictly. Preserve microseconds and ordering across ties, enforce page limits, duplicate rejection and bounded transport including multi-row PostgREST ranges. Return only the T105 discovery fields and cursor to the user-facing layer. Fail closed with fixed errors and no caching, redirects or sensitive logs.
- [ ] Test inaccessible tenants and workspaces, mixed actors, expired and changed sessions, changed grants, mismatched tasks, malformed or unordered pages, equal timestamps, pagination, empty pages and cancellation. Document the server contract for T50.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate T105 discovery and current web authority from T50 navigation, private worker reads and browser tests.

- in_progress — Use T105 under the initiating user’s bearer and verify the exact current grant. Preserve multi-row pagination and microsecond timestamps.

- in_review — PR #373 at 42a886d. Hosted run 51771267312 passed. Independent review assigned. Tests cover microsecond cursors, bounded discovery and T50 viewer rechecks before and after private reads.

- changes_requested — Round 1 on PR #373. A grant can change while the final session check waits, allowing stale history release.

- changes_requested — Fix 1 assigned at 42a886d. Verify the exact grant and live session in the final scoped database check on both paths. Test revocation during the last session lookup.

- in_review — PR #373 at 2c57ed6. Hosted run 51775203733 passed. Independent review assigned. Round 2 rechecks the live session and grant together after session lookup for both list and detail.

- in_review — APPROVE. Hosted run 51775203733 passed. Round 2 approved. List and detail verify the live session and grant together after the final web session lookup.

- done — PR #373 squash-merged at 36623f4. Round 2 approved. List and detail verify the live session and grant together after the final web session lookup.
