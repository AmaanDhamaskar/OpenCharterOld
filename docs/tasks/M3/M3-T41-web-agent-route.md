# M3-T41 Broker authenticated assistant streams from the web server

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T41-web-agent-route |
| Base | milestone/M3 |
| Depends on | T39, T40, T79, T82, T115 |
| Requirements | AG-1, AG-2, AG-5, AG-6, ROLE-3 |
| Security-sensitive | yes |

## Goal

Let a signed-in user request one run in their verified workspace and receive only bound output.

## Scope

apps/web/lib/agent transport and apps/web/app/api/agent route, tests and docs/agent-web.md. Use the existing deployment-controlled private worker configuration. No browser app shell changes.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Require same-origin, bounded POST with CSRF protection, live verified identity, current company, exact grant and selected workspace. Use T115 to verify trusted selections and evidence on the server, reject untrusted IDs or approval instructions and use the private authenticated route. Validate order, size and closure of responses, abort upstream on disconnect and recheck access before releasing sensitive results.
- [ ] Test mixed tenant and compromised upstream, session changes, privilege, expired and absent authority, malformed streams, timeout, cancellation and error redaction. Keep questions out of URLs, client caches and logs. No direct browser access to the worker.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Guard both sides of the server boundary.

- todo — Also depends on M3-T79. The private T39 binding contains grant and session context the panel does not need. Share a separately validated browser projection between T41 and T42.

- todo — Also depends on M3-T82. Use T82 for registration and final run rechecks. T41 owns the authenticated HTTP boundary and transport and integrates server-side selection verification.

- todo — Also depends on M3-T115. Use the T115 server checks before registration and in the T79 final callback followed by a fresh T82 recheck.

- todo — Use T114 through T115 to confirm the original proposer’s receipt independently of admin reviews. Verify the broker session supplied to T40 and recheck the live bearer after all evidence reads.

- in_progress — Accept explicit T115 selections. Bind the original bearer to T40 and T79, verify all final evidence and recheck T82 before releasing results. Keep cancellation and deadlines active through clean EOF.

- in_review — PR #343 at cc6a9de. Hosted run 51673552070 passed. Independent review assigned. Round 1 checks the broker, private worker transport, T115 and T82 rechecks under a 60-second deadline.

- in_review — APPROVE. Hosted run 51673552070 passed. Round 1 approved. Same-origin broker verifies the original session and exact T115 evidence before the last T82 check and uncached release.

- done — PR #343 squash-merged at 3a7b608. Round 1 approved. Same-origin broker verifies the original session and exact T115 evidence before the last T82 check and uncached release.
