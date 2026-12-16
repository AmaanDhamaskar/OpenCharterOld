# M3-T22 Resolve the configured chat model behind one guarded interface

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T22-model-registry |
| Base | milestone/M3 |
| Depends on | T18, T19, T20, T21, T52, T61, T62 |
| Requirements | AG-1, AG-7, AG-9, INT-7 |
| Security-sensitive | yes |

## Goal

Make getModel(task) resolve per-task models for the private worker while ensuring each invocation uses the budget guard.

## Scope

packages/agent/src/models registry, package exports, apps/worker/src/agent/models, tests and docs/agent-models.md. No web imports, prompts or actual network tests.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Use the T52 tracing guard and test ambient tracing denial before invoking a model or graph, including after resume.
- [ ] Use one server-only LangChain interface for all configured providers. Apply the T18 guard to every model attempt. Bind trusted run, task, settings, exact response schema and authorization, deny unbounded alternate invoke or batch paths and disable tracing or callbacks that can leak messages. No implicit provider choice or hard-coded model names.
- [ ] Test routing and partial configuration, extraction, drafting, reasoning and default overrides, strict Zod output, limits, cancellation, disabled deployment and private key isolation. Verify the worker can compile and exercise each adapter with a mock transport.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Unify providers only after the billing guard and dialects are verified.

- todo — Use the T52 tracing guard and test ambient tracing denial before invoking a model or graph, including after resume.

- todo — Also depends on M3-T61. T20 review prompted a check of T19. Its strict object check alone permits unsupported nested schemas and depths beyond the output decoder.

- todo — Also depends on M3-T62. Separate the T18 reservation logic from its authenticated HTTP adapter so T60 can extend the shared journal transport safely.

- in_progress — Integrate the guarded model registry with the worker. Own the package exports while T66 stays inside the checkpoint module. Mock all provider calls.

- in_review — PR #285 at 98a7fe7. Hosted run 49715221705 passed. Independent review assigned. Round 1 covers all four mocked routes, budget and authorization checks and privacy during initial and resumed dispatch.

- changes_requested — Round 1 on PR #285. An exported factory exposes the invokable attempt. The local usage halt is limited to one route.

- changes_requested — Fix 1 assigned at 98a7fe7. Remove alternate dispatch through injectable public guards. Require real authenticated T18/T62 before provider I/O. Share the fallback halt across routes and schema instances for the same run. May also touch worker budget and narrow import-boundary enforcement with tests preserving prior protections.

- in_review — PR #285 at 63073d2. Hosted run 49718677051 passed. Independent review assigned. Round 2 checks the mandatory worker guard, restricted bridge, reservation proof and shared halt across all routes for the same company and run.

- in_review — APPROVE. Hosted run 49718677051 passed. Round 2 approved. The worker guard is mandatory and process-local usage halts cover all model handles for a company and run, even after failed settlement.

- done — PR #285 squash-merged at 45ee8c3. Round 2 approved. The worker guard is mandatory and process-local usage halts cover all model handles for a company and run, even after failed settlement.
