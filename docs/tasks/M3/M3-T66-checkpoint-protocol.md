# M3-T66 Constrain the LangGraph saver to a bounded checkpoint format

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T66-checkpoint-protocol |
| Base | milestone/M3 |
| Depends on | T01, T52 |
| Requirements | AG-1, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Isolate LangGraph protocol handling from the encrypted worker storage binding in T27.

## Scope

Internal packages/agent/src/checkpoints modules, tests and docs/agent-checkpoint-format.md. Use only the pinned LangGraph interface and a narrow private append and replay interface. No public exports, worker, database, provider, dependency or tracing policy changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Enforce one immutable ordered completion batch per checkpoint and task, including the path, ordinary outputs and control writes. Accept an exact retry without more output. Keep the earlier interrupt and decision as separate, verified steps. Never combine writes from two different completions.
- [ ] On both append and replay reject moved resume entries, changed values, reordered outputs, partial batches and extra outputs. Test exact retries and preserve all previous compiled graph and recovery regressions.
- [ ] Verify the pinned saver lifecycle using the actual compiled graph behind T52, including interrupt, fresh-instance restore, pending writes, parent order and current checkpoint selection. Derive thread and namespace from trusted run context and fail closed for unsupported operations. Document the exact interface T27 must bind to the encrypted journal.
- [ ] Use a strict versioned and bounded data format. Only retain the plain state required by the graph. Never persist caller configuration, sessions, capabilities, callbacks or credentials. Reject unknown or malformed data, invalid ordering, conflicting writes, unrelated threads and any constructor or dynamic deserialization. Test these cases, loss of authority, failed append and duplicate resume with a synthetic in-memory store. Keep execution effects out of this protocol.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate the graph protocol and tests from worker persistence. T27 binds this saver to T60 and tests real encrypted recovery.

- in_progress — Implement only the internal graph saver and format over a private append and replay interface. Verify interrupt and restart with the pinned runtime. T27 owns encrypted storage integration and public exports.

- in_review — PR #279 at ab501af. Hosted run 49707561381 passed. Independent review assigned. Verify pinned root-graph protocol, immutable parent and pending write order, plain data bounds, restart after failed appends and duplicate resume.

- changes_requested — Round 1 on PR #279. Unresolved pauses can advance during replay. Runtime writes can arrive after node dispatch.

- changes_requested — Fix 1 assigned at ab501af. Require a matching durable decision before graph resume. Reject interrupted completion or child advancement without the corresponding resume. Prove refused and conflicting retries do not invoke the node.

- in_review — PR #279 at 6d8f42c. Hosted run 49711018312 passed. Independent review assigned. Round 2 checks durability before dispatch, refusal of inconsistent resume histories and recovery after partial appends.

- changes_requested — Round 2 on PR #279. A checkpoint-wide decision may reach a sibling if a sibling interrupt append fails.

- changes_requested — Fix 2 assigned at 6d8f42c. Restrict resume delivery to the exact paused task before node dispatch. Exercise real graph recovery from failed sibling append. Keep the durable decision, replay and single-task checks.

- in_review — PR #279 at 24dfa1c. Hosted run 49714513072 passed. Independent review assigned. Round 3 checks task-specific delivery during recovery after a failed sibling append.

- changes_requested — Round 3 on PR #279. Reordering the resume entry lets conflicting output evade duplicate detection. Rewrite required.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I read the full diff and confirmed that counting ordinary writes cannot prevent index shifting. Rewrite completion identity on PR #279 at 24dfa1c before binding encrypted recovery.

- in_review — PR #279 at 41b815d. Hosted run 49718758992 passed. Independent review assigned. Round 4 reviews the immutable ordered completion batch, its replay and previously verified dispatch safeguards.

- in_review — APPROVE. Hosted run 49718758992 passed. Round 4 approved. A durable decision is delivered only to the exact paused task and completion retries must match the full batch. T74 and T27 bind and serialize recovery.

- done — PR #279 squash-merged at 11dd230. Round 4 approved. A durable decision is delivered only to the exact paused task and completion retries must match the full batch. T74 and T27 bind and serialize recovery.
