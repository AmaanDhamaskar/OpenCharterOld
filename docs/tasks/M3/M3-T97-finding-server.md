# M3-T97 Verify workspace finding pages and committed dismissals on the server

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T97-finding-server |
| Base | milestone/M3 |
| Depends on | T89 |
| Requirements | AG-3, AG-4, AG-9, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Serve only the current user's eligible findings and confirm dismissal of the exact visible version.

## Scope

Server-only apps/web/lib/agent/findings, targeted tests and docs/finding-server.md. Reuse existing authenticated session helpers. No service credentials, route registration, UI or permission changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the current live user, tenant and scoped grant to call T89. Preserve exact timestamps, source identities, workspace and version. Validate bounded pages and exclusive ordering. Reject untrusted fields, inaccessible sources and substituted grants. Never infer access to document contents from finding visibility.
- [ ] Confirm the exact committed dismissal independently using T89's idempotent operation. Handle lost responses, changed facts, expired sessions, conflicting actors and rollback or malformed replies safely. Test both workspaces, read-only operators, privilege loss, foreign references and cancellation. Never report a dismissal from a missing row alone.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Split the authenticated T89 server boundary from T46 browser interactions.

- in_progress — Verify T89 under the viewer grant, including exact page boundaries and independent dismissal confirmation.

- in_review — PR #361 at 41571fe. Hosted run 51725665058 passed. Independent review assigned. Review bounded pages and exact-version dismissal on the authenticated user path.

- in_review — APPROVE. Hosted run 51725665058 passed. Round 1 approved. Scoped finding pages and two matching dismissal receipts. Document commit mode with T46.

- done — PR #361 squash-merged at 0933378. Round 1 approved. Scoped finding pages and two matching dismissal receipts. Document commit mode with T46.
