# M3-T148 Guard session refresh and layout reads on dedicated Agent pages

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T148-agent-workspace-entry |
| Base | milestone/M3 |
| Depends on | T140, T144, T145, T147 |
| Requirements | AG-1, AG-4, AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Complete the entry path identified in [security audit round 3](../../reviews/M3-security.md). Next.js can refresh credentials in the proxy and load membership for the layout before the route-specific checks in T147.

## Scope

apps/web/proxy.ts, the shared apps/web/app/(workspace)/layout.tsx, server-only web Agent entry helpers and any minimal shared membership binding required, focused tests and docs/agent-page-access.md. No changes to ordinary route authorization, database, certificates, product navigation or unrelated page features.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Cover proxy Auth refresh and the workspace layout's signed-in and membership reads on dedicated Agent history, findings list and source pages, and Compliance detail in proposal mode. Use a deadline and the verified Agent transport including after async waits. Preserve identity, role, redirect and cookie behavior, and existing CSP headers. Keep protected page reads independently guarded. If passing a routing marker, strip spoofed input and use it only to select additional transport protections, never to authorize access. Preserve standalone and non-Agent platform support.
- [ ] Use synthetic tests to cover proxy and layout behavior under unsafe TLS or network diagnostics and during normal operation. Include token refresh, safe rendering, refusal before dispatch, path variants including normal framework navigation, and unrelated route controls. Avoid credential data in serialized client state and logs. Document the boundary between dedicated and general workspace pages.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The proxy and shared layout can perform their own credentialed requests on the affected pages. Reuse the T147 page bindings after they land.

- in_progress — Guard the shared proxy and layout on dedicated Agent page requests, preserving standalone access.

- in_review — PR #393 at 9a7a941. Hosted run 51899876637 passed. Independent review assigned. Verify dedicated route detection, cookie refresh, CSP, layout membership and standalone access.

- in_review — APPROVE. Hosted run 51899876637 passed. Round 1 approved. The proxy protects session refresh on dedicated Agent pages. The layout verifies membership independently. Ordinary routes retain their existing behavior.

- done — PR #393 squash-merged at ce8fbbe. Round 1 approved. The proxy protects session refresh on dedicated Agent pages. The layout verifies membership independently. Ordinary routes retain their existing behavior.
