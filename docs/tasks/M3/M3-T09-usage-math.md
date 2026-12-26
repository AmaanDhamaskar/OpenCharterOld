# M3-T09 Compute conservative per-call model reservations

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T09-usage-math |
| Base | milestone/M3 |
| Depends on | T06 |
| Requirements | AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Derive exact model usage and conservative maximum charges before network access.

## Scope

Internal packages/agent/src/models/usage modules and docs/agent-usage.md. No public API, SQL, actual model or runtime wiring.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Use bounded integers and ceiling division in exact currency units. Cover all billable inputs including instructions, wrappers, tool results, cached and reasoning tokens. Require provider-enforced caps or a proven configured worst case. Refuse a request whose cost cannot be bounded. Reject losses from rounding, negative and nonfinite amounts, truncated or inconsistent token counts.
- [ ] Compute settlement from validated provider usage. Keep full reservations on ambiguous failures, timeout or missing usage. Halt on cost or usage overrun. Test near-limit and multi-turn examples, zero availability, repeated attempts and per-model overrides independently.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Define the arithmetic for the worker budget guard.

- in_progress — Assigned conservative token and cost bounds using T06 settings. Test exact arithmetic with partial responses and uncertain usage.

- in_review — PR #254 at cc3c7c6. Hosted run 49662775479 passed. Independent review assigned. Verify exact spend bounds, incomplete metrics and multi-turn enforcement.

- in_review — APPROVE. Hosted run 49662775479 passed. Round 1 approved. Exact cost bounds, retained uncertain charges and overrun denials confirmed. T53 owns lossless provider decoding.

- done — PR #254 squash-merged at e372128. Round 1 approved. Exact cost bounds, retained uncertain charges and overrun denials confirmed. T53 owns lossless provider decoding.
