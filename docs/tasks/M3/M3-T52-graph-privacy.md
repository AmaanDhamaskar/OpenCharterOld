# M3-T52 Prevent implicit tracing in the agent runtime

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T52-graph-privacy |
| Base | milestone/M3 |
| Depends on | T01 |
| Requirements | AG-1, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Apply the constraint in decision 0019 to production graph and chat execution in the presence of ambient tracing settings.

## Scope

Internal packages/agent/src/privacy modules, tests and docs/agent-privacy.md. No public exports, manifest, provider settings, startup integration or new dependencies. T22 and T28 will use this boundary.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Ensure the upstream runtimes consume only callback-free verified configuration. Avoid retaining mutable ambient tracing and diagnostic settings, including accessor-backed values across nested dispatch. Reject unsupported contexts or run with an isolated safe context. Document which trusted construction and explicit configuration the worker must use.
- [ ] Demonstrate fake chat and real compiled graph behavior under an inherited callback accessor that changes on a second read. Include async and nested callers. Preserve the existing positional, explicit options, environment, network and native Node coverage.
- [ ] Inspect the pinned upstream implementations. Provide a reusable guard that fails closed before any graph or model operation could enable LangSmith or other automatic remote tracing. Account for inherited callbacks and ambient tracing context as well as explicit environment flags. Never mutate global configuration or rely on caller-provided environment values to certify the real process. Distinguish unsafe configuration using fixed diagnostics only.
- [ ] Exercise a real compiled LangGraph and fake chat under disabled and adversarial ambient settings. Verify that no implicit network, sensitive console output or tracing callback occurs. Mock network sinks before testing. Include late changes and concurrent runs. Document mandatory integration points, runtime assumptions, provider I/O separation and remaining limitations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — T01 identified tracing-capable transitive dependencies. Protect all production graph and chat entry points before enabling them.

- in_progress — Assigned guard for implicit graph and chat tracing. Exercise pinned libraries under hostile ambient settings with network mocked.

- in_progress — Reassigned after workspace restart. No commits on the task branch beyond dispatch at 9d44085.

- in_review — PR #252 at 4e42b7d. Hosted run 49661131189 passed. Independent review assigned. Verify tracing control, callbacks, async contexts and the native Node 24 smoke test.

- changes_requested — Round 1 on PR #252. The guard checks call options but a separate positional callback could still receive prompts.

- changes_requested — Fix 1 assigned at 4e42b7d. Bind the guard to supported operations and actual arguments. Add positional callback denials and native async context tests.

- in_review — PR #252 at 746f3e6. Hosted run 49665334974 passed. Independent review assigned. Round 2 covers direct method dispatch, positional callbacks and native async context behavior.

- changes_requested — Round 2 on PR #252. Array options on invoke could bypass callback denial for chat and graphs.

- changes_requested — Fix 2 assigned at 746f3e6. Constrain arrays by operation, deny callback-bearing options before execution and test both paths. Correct the two pinned source links.

- in_review — PR #252 at b922c57. Hosted run 49669382237 passed. Independent review assigned. Round 3 covers chat and graph option checks, callback removal and source links.

- changes_requested — Round 3 on PR #252. LangChain and LangGraph can reread changing inherited callbacks after validation.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I confirmed nested calls reuse the ambient context after inspection. Require isolation through dispatch and asynchronous execution. Reassign on PR #252 at b922c57 for fresh review.

- in_review — PR #252 at 2cf2af2. Hosted run 49673193090 passed. Independent review assigned. Round 4 covers fresh context isolation across asynchronous and nested dispatch, original caller restoration and prior regressions.

- in_review — APPROVE. Hosted run 49673193090 passed. Round 4 approved. Verified fresh tracing isolation and callback denials for both runtimes. A disabled upstream client can still read its local profile. Use a dedicated worker account.

- done — PR #252 squash-merged at 2926f38. Round 4 approved. Verified fresh tracing isolation and callback denials for both runtimes. A disabled upstream client can still read its local profile. Use a dedicated worker account.
