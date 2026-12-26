# M3-T88 Run the assistant graph under the private worker’s verified owner

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T88-worker-assistant-graph |
| Base | milestone/M3 |
| Depends on | T17, T22, T27, T28, T36, T60, T78, T81, T82, T93 |
| Requirements | AG-1, AG-2, AG-6, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Provide a single worker entry point for the non-effectful T28 graph. Keep current reader and citation access through the last graph verification and confirm durable completion before returning the result for T82’s final check.

## Scope

Private apps/worker/src/agent/assistant, directly related integration tests and docs/worker-assistant-graph.md. No listener or route registration, migrations, approval nodes, new package exports or provider implementations.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Connect the real T28 graph to T27’s encrypted checkpoints under one T78 owner. Supply trusted T36 readers for the exact accepted selection and session, current authorization and result verification, T22 guarded models when configured and an injected offline financing interpreter. Never accept a caller-selected grant or model source from an untrusted request. Reject closure and any identity or command mismatch.
- [ ] Keep T36 evidence verification inside active ownership. Withhold data-bearing output until the graph has completed durably and T78 has confirmed terminal success. Supply only bounded T39 progress and a single validated final result to the route. Honor aborts and deadlines, deny corrupt or mismatched recovery and avoid duplicate model work on restart. Preserve the live user and original session requirements. A terminal run cannot start over.
- [ ] Exercise the actual graph, checkpoint and owner contracts with isolated fictional fixtures. Cover the Lumen answer, reader and grant substitution, disabled models, partial evidence, failed append or settlement, resume, confirmed success, cancellation and loss of authority. Verify no bearer, model key or private transport state reaches output or checkpoints.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T36 readers require active runs while T82 releases read results only after success. Verify this ordering independently of the HTTP route.

- todo — Also depends on M3-T93. Use T93 in T28, including restart of an answer larger than an inline checkpoint.

- in_progress — Executor assigned to bind non-effectful T28 runs to T78. Cover T93 recovery before verified settlement.

- in_review — PR #324 at 5d6696f. Hosted run 51609317212 passed. Independent review assigned. Verify original-session binding, evidence checks before settlement, T93 partial evidence and completed checkpoint recovery.

- changes_requested — Round 1 on PR #324. Equivalent trusted requests with reordered keys can fail recovery and lose a completed answer.

- changes_requested — Fix 1 assigned at 5d6696f. Serialize the validated T39 request consistently for T28 and T93. Cover reordered fields and denial of changed values on restart.

- in_review — PR #324 at c84121c. Hosted run 51613876182 passed. Independent review assigned. Round 2 covers validated request order, nested ledger questions, Compliance selections and T93 large-result recovery.

- in_review — APPROVE. Hosted run 51613876182 passed. Round 2 approved. Lumen 10,000,000 fully diluted shares. Verified scoped evidence before settlement and recovery of reordered requests without repeated model work.

- done — PR #324 squash-merged at d3fcf68. Round 2 approved. Lumen 10,000,000 fully diluted shares. Verified scoped evidence before settlement and recovery of reordered requests without repeated model work.
