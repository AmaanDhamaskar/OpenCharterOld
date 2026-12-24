# M3-T82 Register and confirm the exact interactive run on the web server

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T82-web-agent-run |
| Base | milestone/M3 |
| Depends on | T02, T07, T39, T77 |
| Requirements | AG-1, AG-5, AG-6, AG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Give the T41 broker a verified T39 binding before any worker dispatch. The T07 database run ID must already exist for the private request to carry it.

## Scope

Server-only apps/web/lib/agent/run, targeted tests and docs/agent-web-run.md. No HTTP route, worker dispatch, user interface, provider, migrations or service-role access.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the verified interactive session and live server-resolved membership and workspace. Derive the exact T02 grant for the requested task. Accept only a trusted selected command, preserve it with a fresh server-generated request ID and resolve its T07 run ID. Keep all six membership timestamp digits. Never accept browser-supplied authority or run identity.
- [ ] Confirm registration under the same session in an independent request before returning the T39 request. Preserve the exact request for bounded retry on a lost reply. Reject rollback, conflicting or malformed receipts, stale grants, terminal runs, cancellation and expiry. Supply the recheck T41 needs before final release, including a valid completed run. T77 still checks original session ownership on the worker.
- [ ] Test exact retry and mismatched company, actor, session, request, task, selected resource, run and grant, cancellation, expiry, tenant isolation, valid completion and lost authority. Verify the result against the actual T39 codec. Keep session material out of the envelope and diagnostics.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Split authenticated registration from T41 transport. T39 requires a run ID before the private request is encoded.

- in_progress — Register the T39 run from an independently accepted command, verify T07 with the original actor and membership, and supply T41’s recheck. Keep the credential and binding on the server.

- in_review — PR #304 at 6f678c1. Hosted run 51549142363 passed. Independent review assigned. The registration adapter verifies both durable run identity and request mapping, then rechecks the original bearer and actor before release.

- in_review — APPROVE. Hosted run 51549142363 passed. Round 1 approved. The broker can register a trusted command, confirm the exact T07 request and run, and recheck the original bearer and grant before final release.

- done — PR #304 squash-merged at 63cb2c1. Round 1 approved. The broker can register a trusted command, confirm the exact T07 request and run, and recheck the original bearer and grant before final release.
