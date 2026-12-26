# M3-T151 Isolate standalone financing requests from the shared HTTPS pool

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T151-offline-verified-fetch |
| Base | milestone/M3 |
| Depends on | T138, T144 |
| Requirements | AG-2, EQ-14, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

The offline-only financing flow must run without Linux procfs. A check of the current TLS setting alone cannot establish how a pooled connection was authenticated. Provide a separate, server-only verified Supabase transport for this standalone case.

## Scope

packages/core/src/agent-verified-fetch.ts and its private transport and diagnostics implementation, a Node-only standalone entry point in packages/core, its package exports if necessary, focused tests and docs/agent-https.md. No edits to web, worker, schema or existing Agent callers.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Reuse T144's origin, method, header, framing, cancellation, cache and error controls. Open a fresh verified HTTPS connection for every standalone dispatch, checking the certificate and hostname. Permit the same explicit HTTP loopback for development. Check disabled TLS and unsafe network diagnostics at dispatch. Refuse active debug categories, key logging and unsafe flags, checking startup information when available. Permit an unavailable procfs snapshot only for the separate standalone client. Document the limits of platforms without that snapshot.
- [ ] Keep the Agent export strictly fail-closed when startup evidence is unavailable. No policy selector, optional bypass parameter, caller-supplied guard or automatic fallback in the Agent API. Do not duplicate the request implementation or expose client-side imports.
- [ ] Test with a synthetic untrusted loopback peer after a process-wide insecure connection, with restored verification and no HTTP at the peer from the standalone callback. Test safe traffic, pre-dispatch refusals across settings changes, cancellation, and a missing startup snapshot where standalone stays usable and Agent requests refuse to dispatch. Use synthetic data only. Keep existing transport tests green.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Independent transport work while T150 protects the web entry. Bind only after task approval.

- in_progress — Reuse the verified HTTPS implementation in a separate standalone export. Keep the strict Agent diagnostics policy intact.

- in_review — PR #396 at c30df62. Hosted run 51912681246 passed. Independent review assigned. Verify the two server exports, TLS connection isolation and diagnostics with missing startup evidence. PostgreSQL image pull failed before the successful retry.

- in_review — APPROVE. Hosted run 51912681246 passed. Round 1 approved. Fresh verified HTTPS per standalone request. Only the standalone export can operate without procfs. Untrusted loopback peer received no HTTP from either callback.

- done — PR #396 squash-merged at b605f8e. Round 1 approved. Fresh verified HTTPS per standalone request. Only the standalone export can operate without procfs. Untrusted loopback peer received no HTTP from either callback.
