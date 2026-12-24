# M3-T27 Checkpoint LangGraph state in the private run journal

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T27-checkpoint-saver |
| Base | milestone/M3 |
| Depends on | T01, T17, T52, T60, T66, T74 |
| Requirements | AG-1, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Resume a graph across process restarts with authenticated, versioned PostgreSQL state.

## Scope

apps/worker/src/agent/checkpoints, required internal packages/agent graph adapter and docs/agent-checkpoints.md. No generated unscoped LangGraph tables, dynamic deserialization or new migration.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Use the T52 tracing guard and test ambient tracing denial before invoking a model or graph, including after resume.
- [ ] Implement the required pinned LangGraph checkpointer semantics against the encrypted journal, including parent order, interrupted tasks and pending writes needed by the chosen graph. Bind thread and checkpoint identifiers to trusted run context. Validate only a bounded known set of plain data structures, never deserialize user constructors or persisted capabilities. Restore current authority independently.
- [ ] Exercise a compiled test graph paused, restarted and resumed from new instances. Cover simultaneous writes, partial failures, wrong runs, revoked membership, stale revisions, corrupted state, untrusted serialized types and duplicate resume. No implicit tracing or bearer persistence.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Use tenant-bound storage that already has RLS and encrypted payloads.

- todo — Use the T52 tracing guard and test ambient tracing denial before invoking a model or graph, including after resume.

- todo — Also depends on M3-T60. Supply a verified starting point to the graph and history viewer after restart.

- todo — Also depends on M3-T66. Separate the graph protocol and tests from worker persistence. T27 binds this saver to T60 and tests real encrypted recovery.

- todo — Also depends on M3-T74. Separate encrypted persistence from T27’s graph invocation, per-run serialization across workers and graph restart proof.

- in_progress — Bind T66 and T74 under T52. Define and test an exclusive invocation contract covering pause lookup, decision verification and persistence, and graph dispatch across workers. T78 implements the database owner. Minimal Agent root exports for this adapter only.

- in_progress — Published branch remains at d9487a4 without an implementation commit. Executor restart queued.

- in_progress — Replacement executor assigned on the unchanged task branch at d9487a4. Follow the original T66, T74 and T52 integration scope with T78 owning database serialization.

- in_review — PR #295 at 7d94d42. Hosted run 51512954904 passed. Independent review queued for the next slot. Round 1 covers encrypted graph pause and resume under exclusive ownership.

- in_review — PR #295 at 7d94d42. Round 1 independent review assigned for encrypted graph pause and resume under exclusive ownership.

- changes_requested — Round 1 on PR #295. Fix 1 queued. An unfinished checkpoint before the first pause cannot resume. Snapshot and validate bounded plain data before the graph sees input.

- changes_requested — Fix 1 assigned at 7d94d42. Recover an authenticated unfinished checkpoint without bypassing a pause or replaying completion. Validate and snapshot bounded schema-checked input before any asynchronous work or graph dispatch. Cover both round 1 findings and preserve T52, T66 and T74 guarantees.

- in_review — PR #295 at 47f7c94. Hosted run 51519012268 passed. Independent review queued for the next slot. Round 2 checks pre-pause recovery and input snapshot.

- in_review — PR #295 at 47f7c94. Round 2 independent review assigned. Verify early input snapshot and restart from a durable unfinished checkpoint.

- changes_requested — Round 2 on PR #295. Fix 2 queued. The initial input can fit the byte limit while its checkpoint exceeds it. Account for all record bounds before acquiring ownership.

- changes_requested — Fix 2 assigned at 47f7c94. Validate the full initial checkpoint’s byte, depth and node bounds before ownership. Cover the reported near-limit case, valid bounded input and guard against callback or graph invocation on denial. Retain all restart and decision tests.

- in_review — PR #295 at 035d196. Hosted run 51523812904 passed. Independent review assigned. Round 3 checks full initial record limits before dispatch.

- in_review — APPROVE. Hosted run 51523812904 passed. Round 3 approved. Graphs recover before the first durable pause. The full initial record is validated before acquisition. Separate entry points guard pause and decision recovery. T78 implements the database owner.

- done — PR #295 squash-merged at 3b6d481. Round 3 approved. Graphs recover before the first durable pause. The full initial record is validated before acquisition. Separate entry points guard pause and decision recovery. T78 implements the database owner.
