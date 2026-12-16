# M3-T18 Enforce budget reservations at the worker model boundary

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T18-guarded-model-call |
| Base | milestone/M3 |
| Depends on | T10, T12, T54 |
| Requirements | AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Permit exactly one bounded provider attempt after an authorized durable reservation.

## Scope

apps/worker/src/agent/budget, narrowly scoped package exports for existing usage helpers, tests and docs/agent-metering.md. Use a mock provider callback only.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Load trusted per-task settings, derive worst-case cost, reserve through the scoped database API and verify a committed matching receipt before I/O. On retries never send again for an existing or uncertain reservation. Bind settlement to verified usage. Handle partial responses, missing metrics, overages, disconnects and deadline failures conservatively and prevent further calls when exhausted.
- [ ] Test concurrent callers, insufficient ceiling, terminal and revoked runs, forged receipts, provider exceptions and lost settlement responses. Enforce cancellation and hard timeouts. No prompt data, customer identifiers or secrets in untrusted diagnostics.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Make billing enforcement independent of the graph and provider.

- todo — Also depends on M3-T54. T06 configures run limits. T09 requires independent worst-case billing evidence for a single provider attempt.

- in_progress — Implement the T10 reservation and settlement protocol against an injected private database interface with exact receipt validation. T62 supplies authenticated HTTP. Map invalid reports to halted, preserve usage on denied output and require T54 evidence.

- in_review — PR #274 at 24da25d. Hosted run 49698987895 passed. Independent review assigned. Verify T10 receipts and provider handling across timeouts, denials and invalid usage. T62 owns the production HTTP binding.

- changes_requested — Round 1 on PR #274. Usage access errors can escape settlement. Cancellation and deadlines can change while reading the result. Fix 1 queued.

- changes_requested — Fix 1 assigned at 24da25d. Treat usage validation exceptions as invalid for settlement and local halt. Contain result access and check cancellation and deadline last, with regressions.

- in_review — PR #274 at 72fa5de. Hosted run 49702323408 passed. Independent review assigned. Round 2 covers unreadable usage, local halt and last-moment result cancellation.

- in_review — APPROVE. Hosted run 49702323408 passed. Round 2 approved. Unreadable usage triggers invalid settlement and a local halt. The guard checks the deadline and cancellation after reading the result. T62 binds the production RPCs.

- done — PR #274 squash-merged at bf942fa. Round 2 approved. Unreadable usage triggers invalid settlement and a local halt. The guard checks the deadline and cancellation after reading the result. T62 binds the production RPCs.
