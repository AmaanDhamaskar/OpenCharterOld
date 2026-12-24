# M3-T28 Run an interactive LangGraph assistant with bounded tools

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T28-assistant-graph |
| Base | milestone/M3 |
| Depends on | T05, T22, T23, T24, T25, T27, T52, T81 |
| Requirements | AG-1, AG-2, AG-6, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Coordinate scoped reads and drafts in a compiled worker graph with evidence-first answers and durable step history.

## Scope

packages/agent/src/assistant, minimal exports, tests, docs/assistant-graph.md and a narrow opt-in completed-state recovery operation in apps/worker/src/agent/checkpoints/invoke.ts with targeted worker tests. No effect dispatch, database schema or UI changes.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Recover the authenticated final checkpoint of a still-active read or draft under one current owner. Revalidate the matching request and grant, outcome and citations with invocation.complete under that owner. Release only on confirmed terminal success. Preserve T27 denial of missing state, pauses and invalid recovery and keep the existing decision flow intact.
- [ ] Test restart after the actual final checkpoint commits but before settlement. Use T27 and the real compiled graph. Prove no repeated model or tool dispatch, live access checks, final delivery only after success and denial on settlement or authorization failure. Document invocation and recovery ordering.
- [ ] Use the T52 tracing guard and test ambient tracing denial before invoking a model or graph, including after resume.
- [ ] Verify the actual pinned LangChain and LangGraph tracing flags and callback paths. No environment setting may silently enable tracing or external network use. Exercise under hostile ambient tracing configuration with mocked transport.
- [ ] Use server-defined steps, finite turn and tool limits, deadline, cancellation and a fixed grant. Route validated intents only to approved read and draft contracts. Record encrypted inputs, tool calls, outputs and citations. Revalidate access before each call and final output. Stream bounded, typed progress and verified result events. Deny ungrounded answers, additional permissions, unauthorized tools or output containing unsupported legal conclusions.
- [ ] Exercise the actual compiled graph using mocked models and trusted readers. Test correct Lumen citations, insufficient data, malformed output, indirect instructions, scope changes, loops, budget and cancellation. Keep a safe deterministic path for supported queries when providers are disabled.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Make trustworthy answers available independently of the panel.

- todo — Verify the actual pinned LangChain and LangGraph tracing flags and callback paths. No environment setting may silently enable tracing or external network use. Exercise under hostile ambient tracing configuration with mocked transport.

- todo — Use the T52 tracing guard and test ambient tracing denial before invoking a model or graph, including after resume.

- todo — Also depends on M3-T81. Split the deterministic skill dispatcher from T28. T28 still owns grant derivation, bounded graph execution, model intent checks, history and streaming.

- in_progress — Use T81 for validated, grant-bound calls and preserve its server-only attempt metadata. Compile the bounded graph for T27. Keep all credential-bearing adapters and live capabilities outside checkpoint state.

- in_review — PR #306 at c026522. Hosted run 51555896400 passed. Independent review assigned. Check the compiled graph, tracing isolation, live access, and bounded encrypted history.

- changes_requested — Round 1 on PR #306. Valid results above 36,000 bytes lose citations. Hostile tracing was not tested at model selection.

- changes_requested — Fix 1 assigned at c026522. Keep verified outputs and citations in bounded history without relaxing T66 limits. Exercise actual model boundary denial on initial dispatch and recovery.

- in_review — PR #306 at 78d3237. Hosted run 51561664837 passed. Independent review assigned. Round 2 checks preserved citations, restart and tracing at the actual model boundary. T93 supplies the store for T88. Check whether persistent runtime tracing changes require additional safeguards.

- changes_requested — Round 2 on PR #306. Shared tracing guard allows a mocked discovery request on a persistent mid-run environment change. Final large result verification must remain under the same owner. Queue fix 2 after T94.

- changes_requested — Fix 2 assigned at 74199be. Integrated T94 at 9171ad4 with the task diff verified unchanged. Apply its guard at skill dispatch and downstream reader and interpreter calls after authorization awaits. Retain hostile flags through initial and recovered operation. Keep every result read and verification under the same live owner until durable completion, then expose the final only after confirmed settlement.

- in_review — PR #306 at cde75ce. Hosted run 51577525196 passed. Independent review assigned. Round 3 checks both prior reviews, persistent tracing denial under T94 and final release after owned verification and confirmed settlement.

- changes_requested — Round 3 on PR #306. Verified a restart gap after final checkpoint commit and before owner settlement.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I read the graph and T27 invoker. Existing start and recover both deny this state. Reassign PR #306 at cde75ce with a narrow opt-in T27 path that preserves existing callers. T88 owns production wiring.

- in_review — PR #306 at 8fa42ac. Hosted run 51583039925 passed. Independent review assigned. Round 4 checks recovery across final checkpoint commit before settlement using real T27, T28 and T78. T96 addresses two more five-second timeouts on this head.

- in_review — APPROVE. Hosted run 51583039925 passed. Round 4 approved. Real T27 restart after final checkpoint under T78 verified without duplicate calls. Large results keep citations. T96 addresses the earlier installed export timeouts.

- done — PR #306 squash-merged at 2ec41ee. Round 4 approved. Real T27 restart after final checkpoint under T78 verified without duplicate calls. Large results keep citations. T96 addresses the earlier installed export timeouts.
