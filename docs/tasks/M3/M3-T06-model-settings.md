# M3-T06 Validate model routing and cost limits from configuration

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T06-model-settings |
| Base | milestone/M3 |
| Depends on | T01 |
| Requirements | AG-7, INT-7 |
| Security-sensitive | yes |

## Goal

Resolve a deployment's explicit default and per-task model settings as pure, validated worker configuration.

## Scope

Internal packages/agent/src/models/settings modules, .env.example and docs/agent-model-settings.md. No package manifest changes or provider imports. Validate independently with the existing tooling.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] T01 supplies the package manifest, Zod and the local TypeScript project.
- [ ] Support OpenAI, Anthropic, Google and a configured OpenAI-compatible HTTPS endpoint, with provider, model and credential routing for default, extraction, drafting and reasoning. No hard-coded product model IDs, implicit credentials, ambient tracing, analytics or undeclared fallback hosts. Disabled by default. Reject invalid overrides before I/O. Expose secrets only to the eventual adapter, never in serializable settings, logs or validation errors.
- [ ] Require explicit positive input and output token bounds, per-run cost limit, monthly ceiling and conservative provider/model-specific price bounds in exact units. Validate integers and decimal configuration without rounding down or overflow. Cover partial, invalid, ambiguous, mixed-provider and absent configuration. Document supported sources and guarded deployment. Network resolution, metering and actual calls are later tasks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Establish configuration without depending on external provider SDKs.

- todo — T01 supplies the package manifest, Zod and the local TypeScript project.

- in_progress — Assigned disabled-by-default model settings, explicit per-task routing and exact limits with mocked environment tests.

- in_review — PR #250 at b3f4d68. Hosted run 49655508167 passed. Independent review assigned. Check disabled defaults, key isolation, per-task provider resolution and exact spending limits.

- in_review — PR #250 at b3f4d68. Round 1 reassigned after workspace restart.

- in_review — APPROVE. Hosted run 49655508167 passed. Round 1 approved. Validated complete per-task settings, disabled defaults, private credentials and exact cost limits.

- done — PR #250 squash-merged at 0e1ffcc. Round 1 approved. Validated complete per-task settings, disabled defaults, private credentials and exact cost limits.
