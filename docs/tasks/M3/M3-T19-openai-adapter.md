# M3-T19 Implement OpenAI and compatible chat over guarded transport

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T19-openai-adapter |
| Base | milestone/M3 |
| Depends on | T01, T05, T11, T53, T54 |
| Requirements | AG-1, AG-7, INT-7 |
| Security-sensitive | yes |

## Goal

Implement the first server-only LangChain chat model backed by explicit OpenAI or compatible endpoint settings.

## Scope

Internal packages/agent/src/models/openai modules, mocked tests and docs/agent-openai.md. Reuse configured transport. No provider defaults, package changes, graph integration or live calls.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Verify the official chat protocol and LangChain chat interface. Map separated server and untrusted messages faithfully. Request one bounded structured answer, disable parallel tools and automatic retries, reject unknown tool calls, refusals, malformed replies or inconsistent usage. Forward exact billing metadata to the guard and respect abort signals. Keep API credentials only at the configured origin.
- [ ] Mock successful, hostile and truncated responses, non-streaming errors, untrusted instructions and telemetry-enabled ambient settings. Verify that no other destinations, logging callbacks or network retries occur. Document protocol compatibility and fail-closed assumptions.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Keep the provider dialect separate from permission and spend enforcement.

- todo — Also depends on M3-T53. T09 needs exact usage evidence. Default JSON number conversion can discard a fractional part before schema validation.

- todo — Also depends on M3-T54. T06 configures run limits. T09 requires independent worst-case billing evidence for a single provider attempt.

- in_progress — Implement the internal adapter with T05 input, T11 and T53 transport, T52 private invocation and T54 evidence. Support strict caller-supplied result validation for T22. Keep raw model instances internal.

- in_review — PR #265 at 5abf4e4. Hosted run 49683120104 passed. Independent review assigned. Check protocol compatibility, single attempt enforcement, authorization and exact usage handling.

- changes_requested — Round 1 on PR #265. Newer OpenAI models reject explicit n. A rejected choice can hide an overrun.

- changes_requested — Fix 1 assigned at 5abf4e4. Omit unsupported n, document system-role compatibility, and preserve authoritative usage and T09 halt independently of choice validation. Add mocked HTTP tests.

- in_review — PR #265 at 98b3f20. Hosted run 49686658388 passed. Independent review assigned. Round 2 verifies request compatibility and settlement on invalid choices.

- in_review — APPROVE. Hosted run 49686658388 passed. Round 2 approved. Verified the native and compatible request variants and retained exact usage when a malformed answer is denied.

- done — PR #265 squash-merged at 221f6fa. Round 2 approved. Verified the native and compatible request variants and retained exact usage when a malformed answer is denied.
