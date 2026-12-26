# M3-T26 Gate worker effects on a committed approval receipt

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T26-action-worker |
| Base | milestone/M3 |
| Depends on | T12, T15, T68 |
| Requirements | AG-5, AG-6, AG-9, REC-7 |
| Security-sensitive | yes |

## Goal

Provide a single private worker executor for the recorded obligation closure effect.

## Scope

apps/worker/src/agent/actions and docs/agent-executor.md. No web route, graph policy changes or direct obligation writes.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Take tenant and action identity only from a trusted execution job. Resolve the exact reviewed action, reject any model or browser supplied effect parameters, and use only the guarded T15 RPC. Validate the durable, tenant-bound result, account for retry ambiguity, record execution identity and handle terminal or unavailable actions distinctly. No generic RPC or pass-through callback.
- [ ] Test direct invocation without a recorded decision, rejected or expired state, changed approvals or accounts, wrong tenant, replay, concurrent execution, invalid response, rollback and timeout. Integrate with the real receipt shape and do not claim completion without durable proof.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Enforce the effect boundary outside the interactive assistant.

- todo — Also depends on M3-T68. The user session may end before the worker resumes. A committed decision must be recoverable independently of the browser. Keep the effect behind the exact T15 approval.

- todo — Use the exact T68 fenced worker procedure that delegates to T15. Verify a committed receipt independently before releasing any result. No unfenced fallback.

- in_progress — Integrate T68 resolution, fenced execution and independent durable receipt checks using the actual T15 shape. Keep to worker agent/actions. T77 is separate run serialization.

- in_review — PR #292 at f31f2a7. Hosted run 49724206256 passed. Independent review assigned. Verify lease binding, committed execution and lost-response recovery.

- in_review — PR #292 at f31f2a7. CI passed. Round 1 verdict not recovered. Fresh review queued.

- in_review — PR #292 at f31f2a7. Fresh reviewer assigned to resume round 1 after session interruption. CI passed, no verdict recovered.

- in_review — APPROVE. Hosted run 49724206256 passed. Round 1 approved. The worker verifies the exact leased decision and independently confirms the committed execution ID before releasing T15’s receipt.

- done — PR #292 squash-merged at e8dbba5. Round 1 approved. The worker verifies the exact leased decision and independently confirms the committed execution ID before releasing T15’s receipt.
