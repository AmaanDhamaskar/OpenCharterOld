# M3-T141 Check inherited worker transports used by Agent requests

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T141-agent-shared-worker-privacy |
| Base | milestone/M3 |
| Depends on | T138, T139, T144 |
| Requirements | AG-1, AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Protect Agent operations that delegate network calls to shared Vault, Equity and Supabase adapters. Complete the worker coverage for [security audit round 2](../../reviews/M3-security.md).

## Scope

Shared worker network adapters outside apps/worker/src/agent, including apps/worker/src/equity-rpc-transport.ts, vault-auth.ts and documents/service-rpc-transport.ts, and their tests and docs/agent-readers.md. Also allow the minimum necessary opt-in at Agent construction and call sites under apps/worker/src/agent. No changes to the core package, web files, database or unrelated transports.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Preserve the existing journal Auth response checks, including rejection of undeclared trailers. Native requests already isolated from the global fetch pool can keep their transport with the diagnostics guard.
- [ ] Use the T144 isolated fetch helper for inherited Agent session reads. Select protections through trusted server code only. Apply the startup guard to Agent operations even when standalone requests run concurrently. Exercise both modes with unavailable startup verification as requested in [round 1](../../reviews/tasks/M3-T141.md). Correct the deployment documentation.
- [ ] Trace the actual calls inherited by agent readers, history, journal and session verification. Use the T138 diagnostics guard before credentialed network dispatch in the inherited paths. Require verified TLS for remote services and reject insecure ambient TLS settings for fetch. Keep the existing loopback policy and bound responses. Document the coverage and any platform implications.
- [ ] Preserve independent Vault, Equity and session behavior including deployment defaults, failure semantics, deadlines, audit and role checks. Avoid unnecessary restrictions on unrelated paths. Add representative synthetic regression tests for denial before dispatch and safe controls. Keep fixtures, secrets and traffic out of logs.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Cover shared worker dependencies identified during the second review.

- in_progress — Guard inherited worker transport calls used by Agent flows. Keep coverage separate from T139.

- in_review — PR #384 at 75befda. Hosted run 51846363229 passed. Independent review assigned. Check worker requests inherited from Vault, Equity and Auth. T142 handles Core ledger page reads.

- changes_requested — Round 1 on PR #384. Standalone operations must keep working without procfs. Queue fix 1 for caller-specific checks and T144 integration.

- changes_requested — Round 1 requested changes. Queue fix 1 behind T144 and T139 to allow a small opt-in at overlapping worker call sites.

- changes_requested — Fix 1 assigned at 7f60c71. Use T144 for Agent-only shared session requests. Keep standalone callers usable without procfs. Test the distinction.

- changes_requested — Fix 1 in progress. The initial change to journal Auth lost undeclared trailer rejection. Preserve the native checks.

- in_review — PR #384 at 67ec0ca. Hosted run 51879232379 passed. Independent review assigned. Confirm standalone session behavior, protected Agent authorization and preserved native journal checks.

- in_review — APPROVE. Hosted run 51879232379 passed. Round 2 approved. Agent protections apply per caller. Standalone operations work without procfs and journal Auth still rejects undeclared trailers.

- done — PR #384 squash-merged at 8d15f38. Round 2 approved. Agent protections apply per caller. Standalone operations work without procfs and journal Auth still rejects undeclared trailers.
