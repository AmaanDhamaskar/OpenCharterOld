# M1-T49 Lease-aware extraction polling and settlement

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T49-extraction-polling |
| Base | milestone/M1 |
| Depends on | T11, T38, T42 |
| Requirements | REC-4, REC-5, ROLE-4 |
| Security-sensitive | yes |

## Goal

Separate worker lifecycle and retry logic from T12’s cryptographic processing of a claimed version. Follow [the extraction contract](../../extraction-jobs.md).

## Scope

New internal polling module and tests under apps/worker/src/documents plus related docs. Round 1 scope amendment permits the minimum necessary T42 internal transport and extraction client changes to recheck the attempt deadline after synchronous preparation and before dispatch. Preserve the synchronous vault API and default timeouts. No worker startup, database migration or UI changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T42’s configured company client and the original frozen claim. Run at most one active job at a time per loop with a bounded poll rate even when there is no work or a call fails. Acquire an audited original under the claim and pass the verified receipt, claim and abort signal to an injected processor. T12 supplies that processor and configures the loop.
- [ ] Enforce cancellation and deadlines before lease expiry, including delays before receipt of the claim. Stop pending I/O on shutdown. Do not allow a stalled processor to accumulate in the background. Never use a stale or unauthorized result. Handle typed processing failures and transient errors with bounded retries and the T11 attempt fence. Keep identical publication envelopes on completion retries, and account for ambiguous commit outcomes. Never emit sensitive data or diagnostics.
- [ ] Test empty polls, delays, restart recovery, serialization and lost responses, success, cancellation during each stage, revoked access, permanent and retryable failure, overlap prevention and a processor ignoring abort. Use controlled time, synthetic data and mock RPCs. Document T12 startup and processor interfaces.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T11, T38, T42.

- in_progress — Executor assigned lease-aware polling, shutdown and settlement using the reviewed T42 client. Keep the T12 processing callback independent from worker startup and synchronous vault handlers.

- in_review — PR #56 at cdecfc2. Fresh independent review assigned.

- changes_requested — Round 1. First fix assigned to check the lease immediately before dispatch, after validation and serialization. Narrow T42 transport edits permitted. Hosted run 49088967399 passed.

- in_review — PR #56 at e83ebb2. Fresh second review assigned to verify pre-dispatch checks after serialization against both clocks. The executor recorded zero late requests and 817 passing tests.

- in_review — APPROVE. Hosted run 49094228624 passed. Independent 817-test run passed. Both wall-clock and monotonic deadline tests prevented late dispatch after serialization.

- done — PR #56 squash-merged. T12 supplies the processor and startup configuration. The loop drains one processor before starting another.
