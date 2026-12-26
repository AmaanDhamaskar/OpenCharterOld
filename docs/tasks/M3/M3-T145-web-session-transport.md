# M3-T145 Support a dedicated transport for verified web sessions

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T145-web-session-transport |
| Base | milestone/M3 |
| Depends on | T138 |
| Requirements | AG-1, AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give Agent requests a way to use a dedicated fetch function through the entire server session and membership flow. This is a prerequisite for [T140](../../reviews/tasks/M3-T140.md) and T143.

## Scope

Only the shared server bindings apps/web/lib/auth/session.ts and supabase.ts, related tests and docs/agent-session-transport.md. Keep changes out of Agent callers, Vault, Equity, Compliance, browser and proxy code. No new dependencies or Node-only imports in shared auth.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Let trusted server callers pass an optional request-local fetch implementation compatible with typeof fetch and a before-dispatch check through the verified worker session helpers. Include getVaultSession, getEquityWorkerSession and getEquityLedgerSession. Preserve existing call signatures for ordinary callers, deadlines, signal binding, no-store, redirect refusal and all authentication, identity, authorization and cookie checks.
- [ ] Ensure every session lookup, refresh, company and membership read issued by the client uses the supplied fetch implementation and checks immediately before dispatch. Do not fall back on failure, leak state across requests or let a client select the transport. Use synthetic tests to exercise multiple requests, check failure after a wait, overlapping callers, safe defaults and dispatch options. T140, T142 and T143 integrate the isolated fetch from T144 separately.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Split shared session integration from the T140 fix. Pass only server-controlled transport functions.

- in_progress — Thread trusted request-local functions through the session APIs without changing unguarded callers.

- in_review — PR #387 at 02d1ea8. Hosted run 51850528188 passed. Independent review assigned. Verify every Supabase session dispatch including token refresh, memberships and defaults.

- in_review — APPROVE. Hosted run 51850528188 passed. Round 1 approved. Request-local checks and fetch apply to Auth, refresh and tenant reads.

- done — PR #387 squash-merged at 39c2779. Round 1 approved. Request-local checks and fetch apply to Auth, refresh and tenant reads.
