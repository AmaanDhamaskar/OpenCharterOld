# M3-T135 Read private run details through the authenticated web server

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T135-history-web-detail |
| Base | milestone/M3 |
| Depends on | T41, T132, T134 |
| Requirements | AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T50 a server-only operation for a single authorized and audited run detail, with the exact T134 contract and T132 session checks.

## Scope

apps/web server-only history transport and detail operation, focused tests and docs/agent-history-web.md. Use existing web server protections and request conventions. No UI shell, worker changes or direct database service authority.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T132 authorizeAgentHistoryRun and getWorkerInput. Authenticate the existing private worker with the broker secret and independent viewer bearer. Require opt-in configuration. Send only the T134 selection, enforce strict framing, deadlines, cancellation, byte limits, no redirects or caching and exact response binding. Handle errors without exposing sensitive details.
- [ ] Recheck the current grant and session via T132 after the worker wait, verify expiry at release and return only validated user-facing detail. Keep credentials, claims, private bindings and raw errors out of browser responses and logs. Test revoked authority, mixed identities, unavailable configuration, malformed, oversized and interrupted responses with an isolated worker fixture. Document the integration for T50 and T131.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate server transport validation from T50 navigation and browser coverage.

- in_progress — Use the T134 private contract with T132 server session checks. Test a bounded response against an isolated worker fixture.

- in_review — PR #377 at e4a554c. Hosted run 51792640993 passed. Independent review assigned. The server verifies the T134 response through EOF and rechecks T132 grant and session before release.

- changes_requested — Round 1 on PR #377. The web server trusts denial headers before receiving the full response. The oversize test also fails on length mismatch.

- changes_requested — Fix 1 assigned at e4a554c. Verify empty 401 and 403 responses through EOF. Test interruptions, invalid denial framing and early rejection for an oversized length.

- in_review — PR #377 at eb9e9da. Hosted run 51795926107 passed. Independent review assigned. Round 2 checks empty access denials through EOF and rejects an oversized declaration before reading the body.

- in_review — APPROVE. Hosted run 51795926107 passed. Round 2 approved. The web server rechecks the live grant after the worker read and verifies the full response, including empty denials.

- done — PR #377 squash-merged at b0ca5c5. Round 2 approved. The web server rechecks the live grant after the worker read and verifies the full response, including empty denials.
