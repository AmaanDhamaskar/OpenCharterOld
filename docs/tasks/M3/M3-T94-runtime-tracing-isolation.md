# M3-T94 Block tracing throughout graph execution and recovery

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T94-runtime-tracing-isolation |
| Base | milestone/M3 |
| Depends on | T52, T27 |
| Requirements | AG-1, AG-6, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Prevent implicit LangSmith discovery, tracing and logging from settings that become hostile after an asynchronous operation has started. T28 round 2 recorded a discovery attempt at a mocked sink.

## Scope

Internal packages/agent/src/privacy, focused tests and docs/agent-privacy.md. No public API changes, provider implementations, new network paths or changes to the assistant graph on PR #306.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Verify pinned upstream behavior and close the gap across graph cleanup, callbacks, nested calls, other tasks, exceptions and recovery. Keep existing entry denials. Prevent implicit callbacks, telemetry, discovery, diagnostic disclosure and network even after environment changes persist for the rest of the invocation. A hostile runtime must not silently continue to model or tool dispatch. Do not rely solely on checking after completion.
- [ ] Keep unrelated operations isolated, including overlapping calls. Never temporarily clear or restore real process flags, mutate credentials, patch network sinks in production or weaken existing privacy checks. Prefer documented pinned runtime controls. Document assumptions and the boundaries enforced.
- [ ] Use actual compiled graphs and pinned chat calls with fully mocked external transports, logging and callback sinks. Set hostile flags during an asynchronous graph node and leave them active through completion and failure. Verify zero external calls, sensitive output or trace callbacks, including from pending work. Test concurrent and nested calls, restart and safe operation after recovery. No live discovery or provider requests.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Prerequisite for T28 fix 2. Reproduce the mocked discovery attempt and eliminate it under persistent mid-invocation tracing changes.

- in_progress — Review T28 round 2 and exercise persistent hostile settings through later callback configuration. Keep T52 entry protections intact.

- in_review — PR #311 at 474afcf. Hosted run 51569202832 passed. Independent review assigned. Verify pinned dispatch and callback internals, behavior under persistent flag changes and isolation of unrelated calls before T28 resumes.

- changes_requested — Round 1 on PR #311. Same-node plain tools need an explicit dispatch check, retries can log private errors, and sibling tasks share a mutable denial error.

- changes_requested — Fix 1 assigned at 474afcf. Provide an internal guarded plain tool call for T28 and subsequent graphs. Block diagnostic disclosure before retry and give each sibling its own fixed error. Test all three cases. Keep T28 wiring on its own branch.

- in_review — PR #311 at 3e7b1df. Hosted run 51573237674 passed. Independent review assigned. Round 2 verifies plain tool checks, sibling error isolation, suppressed retry diagnostics and all prior privacy tests.

- in_review — APPROVE. Hosted run 51573237674 passed. Round 2 approved. Guard pinned callback setup, nested calls, retries and tool dispatch. Recheck these internal integrations on each LangChain or LangGraph upgrade.

- done — PR #311 squash-merged at 1b21df2. Round 2 approved. Guard pinned callback setup, nested calls, retries and tool dispatch. Recheck these internal integrations on each LangChain or LangGraph upgrade.
