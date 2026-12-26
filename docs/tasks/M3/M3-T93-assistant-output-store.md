# M3-T93 Recover large cited results from encrypted tool history

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T93-assistant-output-store |
| Base | milestone/M3 |
| Depends on | T17, T28, T39, T60, T74, T78 |
| Requirements | AG-1, AG-2, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Keep complete and partial cited results that fit the T39 wire limit but exceed T28’s inline limit available through verified restart.

## Scope

Private apps/worker/src/agent/assistant-output, integration tests and docs/assistant-output-history.md. Implement T28’s output store contract with T17 and T60. No new database storage, graph code, listener or public exports.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind every write and read to the exact trusted user session, owner, company, grant, registered request and run. Verify a bounded T39 frame and digest. Use the encrypted tool-result purpose and exact sequence and payload ID. Confirm the durable record independently. Check capacity and deadlines, clear owned plaintext buffers and withhold results after cancellation or lost access.
- [ ] Handle restart and ambiguous delivery without replacing a committed event. Test a large complete answer and a partial one with citations alongside actual encrypted checkpoints. Include changed request, digest, payload identity, purpose and tenant, stale session, corrupt or missing output, capacity, cancellation and retry after losing a committed reply. Keep T66 and T74 limits intact. No bearer or service credentials in any payload, result or log.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T28 round 1 exposed a size gap between the 64 KiB journal checkpoint and the 128 KiB wire frame. Bind larger frames to the existing tool-result journal.

- in_progress — Implement T28 encrypted output retrieval under T78. Verify purpose and immutable identity after restart, large partial and complete results, capacity and ambiguous delivery. Keep T66 limits intact.

- in_review — PR #319 at 82d878c. Hosted run 51591845248 passed. Independent review assigned. Verify exact owner, session and full request identity, large partial results and ambiguous reply recovery.

- changes_requested — Round 1 on PR #319. Malformed bearer errors need redaction. In-flight cancellation can cross the final read handoff.

- changes_requested — Fix 1 assigned at 82d878c. Reject malformed claims with a fixed error. Recheck ownership, deadline and cancellation before returning. Clear withheld copies and exercise cancellation and ownership loss with an intact durable frame.

- in_review — PR #319 at 08001ec. Hosted run 51595436252 passed. Independent review assigned. Round 2 checks redaction and read handoff cancellation or ownership loss with intact committed history.

- in_review — APPROVE. Hosted run 51595436252 passed. Round 2 approved. Verified encrypted large frames and citations on restart, redacted bearer denials and cancellation at handoff. T88 integrates the store.

- done — PR #319 squash-merged at 88360aa. Round 2 approved. Verified encrypted large frames and citations on restart, redacted bearer denials and cancellation at handoff. T88 integrates the store.
