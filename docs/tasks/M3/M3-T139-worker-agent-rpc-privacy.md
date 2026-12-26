# M3-T139 Guard Agent worker RPCs before credentials leave the process

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T139-worker-agent-rpc-privacy |
| Base | milestone/M3 |
| Depends on | T138, T144 |
| Requirements | AG-1, AG-3, AG-5, AG-6, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Resolve the first finding in [security audit round 2](../../reviews/M3-security.md) across direct agent worker network operations.

## Scope

Direct transports under apps/worker/src/agent only, their dedicated tests and docs/agent-privacy.md. T141 handles the lower level shared worker transports. Do not change the core guard, shared transports or model registration.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T144 for the route registration and final read, with the synthetic HTTPS regression from [round 1](../../reviews/tasks/M3-T139.md). Isolate the shared authorizer in that test. The inherited authorizer is handled by T141. Correct the fetch and deployment documentation.
- [ ] Use the T138 guard at point of use before each credentialed network request inside the agent worker. Cover polling, action execution, findings, invocations, proposals, journal, history, Vault selection, Compliance and the route Supabase client. Keep HTTPS peer verification mandatory, including rejecting insecure ambient TLS settings for fetch. Preserve supported local loopback, cancellation, timeouts, cleanup, error redaction and normal agent operation.
- [ ] Verify the guard across transports including retries with mock or loopback tests and synthetic settings. Prove that neither a poll nor an action resolution or execution can send service credentials under unsafe settings, including settings introduced after client creation. Check normal calls and keep real secrets and request data out of all output.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Audit round 2 requires guard coverage beyond the three T138 paths.

- in_progress — Guard direct Agent RPCs including polling, decisions and history. Check all Agent worker native clients and fetch.

- in_review — PR #385 at cf74bf2. Hosted run 51845994483 passed. Independent review assigned. Verify all direct worker transports before dispatch and on retries.

- changes_requested — Round 1 on PR #385. A previous unverified connection can outlive the ambient setting. Queue fix 1 after an isolated HTTPS transport is available.

- changes_requested — Round 1 requested changes. Fix 1 queued behind T144 for credentialed route reads.

- changes_requested — Fix 1 assigned at bc969fb. Use T144 for route reads. Test that the restored TLS setting cannot reuse an unverified connection.

- in_review — PR #385 at de1dae5. Hosted run 51873503583 passed. Independent review assigned. Verify the isolated route reads under restored TLS settings. T141 covers the shared authorizer.

- in_review — APPROVE. Hosted run 51873503583 passed. Round 2 approved. All direct worker requests check diagnostics. Registration and final verification use the isolated client.

- done — PR #385 squash-merged at 4b428df. Round 2 approved. All direct worker requests check diagnostics. Registration and final verification use the isolated client.
