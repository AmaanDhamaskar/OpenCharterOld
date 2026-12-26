# M3-T74 Bind checkpoint records to encrypted worker history

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T74-checkpoint-journal |
| Base | milestone/M3 |
| Depends on | T17, T60, T66 |
| Requirements | AG-1, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Supply the bounded T66 journal interface from the authenticated T17 and T60 history operations, separately from compiling and running a graph.

## Scope

Only apps/worker/src/agent/checkpoints journal binding, its tests and docs/agent-checkpoint-journal.md. No database changes, graph execution, package exports or new grants.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Recover and authenticate the complete current committed prefix for one trusted interactive binding. Return the full sequence revision and only ordered checkpoint records. Enforce T66 limits and strict UTF-8. Clear plaintext buffers, handle interleaved audit entries, respect cancellation, and recheck live authority and stable head before release.
- [ ] Compare against the full expected revision and use the exact next sequence and checkpoint purpose. Confirm the durable sealed event before success. Retry only the identical sealed record. On ambiguity or crash require authenticated recovery before further work. Never persist a credential or unsealed recovery data.
- [ ] Use real T17 encryption and T60 recovery with a synthetic transport. Test multi-page history, restarts, revocation, tampering, wrong tenant or run, excessive data, malformed text, stale revisions, racing writers, refused appends and replies lost after commit. Keep the interface usable for T58 with independent job authority.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate encrypted persistence from T27’s graph invocation, per-run serialization across workers and graph restart proof.

- in_progress — Implement authenticated encrypted storage for T66 using T17 and T60. Keep package API changes and graph serialization for T27.

- in_progress — PR #291 in implementation. Verify both T60 recovery caps before committing the next checkpoint, including interleaved non-checkpoint events. May extend worker journal/index.ts narrowly to enforce the limits while preserving existing callers.

- in_review — PR #291 at 469290a. Hosted run 49722948407 passed. Independent review assigned. Round 1 covers stable authenticated recovery, identical sealed retry and full-journal limits before append.

- in_review — APPROVE. Hosted run 49722948407 passed. Round 1 approved. Recovery validates the full authenticated prefix and bounds before append. An ambiguous dispatch retries only the identical seal. Delegated timeouts can surface as cancellations.

- done — PR #291 squash-merged at b4f9870. Round 1 approved. Recovery validates the full authenticated prefix and bounds before append. An ambiguous dispatch retries only the identical seal. Delegated timeouts can surface as cancellations.
