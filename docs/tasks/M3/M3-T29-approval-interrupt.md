# M3-T29 Interrupt and resume only against the exact agent decision

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T29-approval-interrupt |
| Base | milestone/M3 |
| Depends on | T13, T14, T26, T27, T28, T78, T80 |
| Requirements | AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Pause an interactive proposal at a durable human checkpoint and allow a separate authorized worker to resume it safely.

## Scope

packages/agent/src/assistant approval graph, minimal exports, tests and docs/agent-interrupt.md. Inject trusted proposal, decision and execution operations. T91 and T92 supply the private production adapters. No browser trust, alternate closure path or direct SQL.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Accept a proposal only from a deliberate trusted user selection on an authorized run. Persist the exact pending action and use the pinned LangGraph interrupt API. Reload the stored decision and exact bound state on resume. A model message, arbitrary resume value, new grant or replacement action cannot confer permission. Delegate only approved execution to the injected T26 contract and record the terminal result. Bind any scalar resume to independent verification before effect dispatch. Keep a replacement separate from the original pause.
- [ ] Prove real graph restart, duplicate interrupts and resumes, edit, rejection, expiry, forged decision, grant change, stale obligation and recovery from lost worker responses. Use the actual T66 saver and verified journal contract with synthetic adapters. Verify audit order contains the initiating input, proposal, approver reference and outcome with no accessible credentials.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Keep human review durable across a worker restart.

- todo — Also depends on M3-T78. T27 defines and tests the exclusive invocation contract around the graph. T78 binds it to T77 before any worker route or poller can invoke a graph.

- todo — Also depends on M3-T80. Split T13 transport and durable receipt verification out of T29 so graph recovery can be reviewed independently.

- todo — T29 owns the compiled graph and recovery contract. T91 and T92 verify encrypted history and production worker integration separately.

- in_progress — Bind an exact T66 interrupt to the original T80 proposal, durable decision and T26 execution. Apply T94 dispatch checks after authority waits. Plan for reordered, separately approved edit jobs in T92.

- in_review — PR #318 at af4b874. Hosted run 51591354560 passed. Independent review assigned. Check exact pause identity, T26 and T80 contracts, restart, denied dispatch and approval boundaries.

- in_review — APPROVE. Hosted run 51591354560 passed. Round 1 approved. Verified restart, decision binding and T26 dispatch. Include expiry between decision lookup and execution in T92.

- done — PR #318 squash-merged at 947b8da. Round 1 approved. Verified restart, decision binding and T26 dispatch. Include expiry between decision lookup and execution in T92.
