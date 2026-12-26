# M3-T154 Keep verified loopback requests on direct connections

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T154-direct-loopback |
| Base | milestone/M3 |
| Depends on | T144, T151, T152, T153 |
| Requirements | AG-1, AG-2, AG-4, AG-5, AG-9, EQ-14, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Resolve the [round 5 security finding](../../reviews/M3-security.md) for the HTTP development gateway. Neither verified client may send credentials to an environment proxy or a process-wide dispatcher.

## Scope

packages/core/src/verified-supabase-fetch.ts and private network helpers, direct regression tests and minimal test-only updates for fixtures that stubbed global fetch, docs/agent-https.md. No changes to product callers, other transports, applied migrations, CI gates or dependencies.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use a direct native connection to the configured literal 127.0.0.1 and port in both verified clients. Avoid the process-wide dispatcher, agents and environment proxies. Do not change global settings or weaken HTTPS, diagnostics, cancellation, deadline, origin, header, method, redirect, framing, byte streaming or redacted error guarantees. Do not allow a caller-controlled override or production test switch. Preserve the existing exported APIs.
- [ ] Add a regression using an isolated Node 24 child with environment proxying enabled, no loopback exclusions, separate local proxy and destination, and synthetic user and refresh requests. Prove that the proxy is active with a harmless control request. Both verified callbacks must reach only the configured local endpoint. Assert zero forwarding to the proxy, including when a redirect is refused. Test abort and stream handling. No real secrets or external requests.
- [ ] Preserve existing unit coverage by moving mocks to the narrow network boundary only where necessary. Keep actual dispatch tested without mocks, including diagnostic and transport child processes. No broad test skips, production fallbacks or suppression of failing assertions. Verify the isolated production browser and worker suites, including sign-out HTTP checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Shared fix for Agent and standalone loopback HTTP. Keep non-loopback behavior unchanged.

- in_progress — Use direct loopback for both verified clients and test a live local environment proxy with harmless control traffic.

- in_review — PR #399 at 2c337a3. Hosted run 51939189794 passed. Independent review assigned. Review direct native loopback dispatch, active proxy control, test boundary and equivalent response guarantees.

- in_review — APPROVE. Hosted run 51939189794 passed. Round 1 approved. Verified both clients reach the configured loopback service directly. Active proxy received only the harmless control.

- done — PR #399 squash-merged at fd40113. Round 1 approved. Verified both clients reach the configured loopback service directly. Active proxy received only the harmless control.
