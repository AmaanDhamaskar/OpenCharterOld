# M3-T138 Guard production agent requests against network diagnostics

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T138-agent-network-diagnostics |
| Base | milestone/M3 |
| Depends on | T11, T40, T41, T49, T51, T135 |
| Requirements | AG-1, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Enforce the network logging restrictions documented for Agent deployment before credentialed transport dispatch. Address [M3 security audit round 1](../../reviews/M3-security.md).

## Scope

Production web broker and private history transports under apps/web/lib/agent, the provider transport under packages/agent/src/models, a shared Node-only helper under packages/core with a private-to-Node export if useful, focused regression tests, and agent privacy and deployment documentation. The live evaluation runner may reuse the same guard if all existing protections remain. No provider or protocol changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Reject credentialed dispatch through the web broker, history transport and provider adapters when NODE_DEBUG or NODE_DEBUG_NATIVE is set to a nonempty value or Node's HTTP, HTTPS, HTTP2, NET or TLS debug category is active. Check the actual process, including startup debug categories still active after clearing environment values. Check at point of use, including after asynchronous preparation. Suppress any credentialed requests, use fixed failures and keep secrets out of errors and logs.
- [ ] Refuse TLS key logging including SSLKEYLOGFILE and Node keylog startup options. Account for supported startup spellings and options sources. Preserve the T49 live runner's conservative checks, Node-only package boundaries, ordinary configured startup, deadlines, metering and existing successful flows. Document deployment restrictions including diagnostic settings that must be disabled at process start.
- [ ] Prove denials before network dispatch and safe success controls for both web and model paths with synthetic credentials, mocked transports and isolated processes as needed. Test active startup categories, cleared environment, unsafe settings added after initialization and TLS logging without writing session keys or printing credentials. Run all existing offline evaluations and the integrated browser and gateway suite.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Block milestone merge pending the production diagnostics guard and fresh audit.

- in_progress — Extend production web, history and model dispatch protections. Verify denial before network I/O and preserve the existing live-evaluation guards.

- in_review — PR #383 at 2366f39. Hosted run 51828857204 passed. Independent review assigned. Check the shared Node guard, dispatch denials and deployment limits.

- changes_requested — Round 1 on PR #383. The worker startup flags conflict with the guard. A cleared inherited TLS option is unverified outside Linux.

- changes_requested — Fix 1 assigned at 2366f39. Include worker launchers, their tests and setup docs. Preserve both start and dev with safe optional .env.local settings. Verify mocked provider dispatch through those launchers and reject unsafe or unverifiable startup diagnostics on all supported platforms. Document startup requirements.

- in_review — PR #383 at 50543ca. Hosted run 51836003476 passed. Independent review assigned. Round 2 checks normal worker startup, diagnostic refusal and the protected transport environment.

- changes_requested — Round 2 on PR #383. Startup refusal could retain a model reservation without a provider call.

- changes_requested — Fix 2 assigned at 50543ca. Include production interactive and sweep budget guards, T49, tests and operator docs. Apply the shared startup check before reserving, preserve checks at dispatch and retain conservative accounting for ambiguous requests.

- in_review — PR #383 at a2c5889. Hosted run 51839988658 passed. Independent review assigned. Round 3 checks refusal before budget reservation with the launch and transport guards in place.

- in_review — APPROVE. Hosted run 51839988658 passed. Round 3 approved. Agent requests require verifiable Linux startup diagnostics. Unsafe settings block dispatch and new budget reservations. Worker launchers preserve optional local configuration.

- done — PR #383 squash-merged at 7caf885. Round 3 approved. Agent requests require verifiable Linux startup diagnostics. Unsafe settings block dispatch and new budget reservations. Worker launchers preserve optional local configuration.
