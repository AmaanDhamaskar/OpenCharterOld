# M3-T17 Write and verify encrypted agent events in the worker

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T17-run-journal |
| Base | milestone/M3 |
| Depends on | T08, T12 |
| Requirements | AG-1, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Connect the trusted worker to the private run log for authenticated append, retrieval and immutable receipt checks.

## Scope

apps/worker/src/agent/journal, tests and docs/agent-journal.md. Reuse the private worker transport, company key and T04 helpers. No approval logic, public endpoints or graph implementation.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Every successful journal operation must verify the local session expiry and monotonic deadline after its final substantial synchronous work, including validation and cleanup. In prepare, clear the temporary buffer on every path and finish cleanup before the final check. Preserve original errors, cancellation and denial behavior.
- [ ] Use controlled clocks to prove expiry during cleanup prevents successful preparation, the temporary buffer is cleared and no append occurs. Retain the HTTP regressions for identity, serialization and confirmation.
- [ ] Strictly validate all bindings for run inputs, outputs, tool calls, results and snapshots. Encrypt before persistence and derive identity and purpose from trusted context before opening. Reject malformed responses, stale grants, wrong companies, omissions, replayed sequences and rollback-only receipts. Bound reads, time and aborts. Keep secrets and private content out of errors.
- [ ] Prove durable retries after ambiguous responses, authentication failure, wrong key, swapped ciphertext and revoked access. Document safe crash recovery and how callers supply verified configuration.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Establish a trusted persistence adapter before graph checkpointing.

- in_progress — Implement the private worker journal against the T08 interactive RPCs with T04 encryption, exact grant and session verification and durable replay checks.

- in_review — PR #263 at c7bf80d. Hosted run 49681415124 passed. Independent review assigned. Check verified interactive grants, scoped encryption, committed receipts and readback with expected references. T59 and T60 cover cold starts.

- changes_requested — Round 1 on PR #263. Reject duplicate keys and inexact numeric bindings before parsing. Check expiry and deadline immediately before dispatch. Fix 1 queued behind T24.

- changes_requested — Fix 1 assigned at c7bf80d. Reject ambiguous wire JSON and inexact numeric bindings with bounded checks. Recheck the bearer and deadline after serialization before opening the connection. Exercise both regressions through HTTP.

- in_review — PR #263 at 2b73718. Hosted run 49685403998 passed. Independent review assigned. Round 2 checks exact wire values and final session validation before dispatch.

- changes_requested — Round 2 on PR #263. Ambiguous Auth identity and expiry during receipt confirmation remain possible. Fix 2 queued for the next free executor.

- changes_requested — Fix 2 assigned at 2b73718. Reject ambiguous Auth replies before RPC or key access. Recheck expiry and deadline after final confirmation before releasing the receipt. Add HTTP and clock regressions.

- in_review — PR #263 at 483774a. Hosted run 49689559045 passed. Independent review assigned. Round 3 checks ambiguous Auth responses and expiry while processing the final confirmation.

- changes_requested — Round 3 on PR #263. The plaintext wipe can finish after the operation deadline or token expiry.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I verified at 483774a that prepare checks authority before its finally block clears the framed buffer. No timer can interrupt the wipe. Keep PR #263 open and queue a bounded change to enforce the same rule at all operation exits.

- changes_requested — Rewritten task assigned on PR #263 at 483774a. Verify the final session and deadline after synchronous cleanup and test expiration during the wipe.

- in_review — PR #263 at a2af0d3. Hosted run 49693697832 passed. Independent review assigned. Round 4 on the revised task checks expiry during cleanup, zeroed temporary buffers and all prior regressions.

- in_review — APPROVE. Hosted run 49693697832 passed. Round 4 approved. Rejects ambiguous identities and RPCs. Controlled clocks verify expiry during serialization, confirmation and cleanup. T60 handles restart.

- done — PR #263 squash-merged at f49a17f. Round 4 approved. Rejects ambiguous identities and RPCs. Controlled clocks verify expiry during serialization, confirmation and cleanup. T60 handles restart.
