# M3-T102 Keep leased journal requests inside the invocation guard

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T102-owned-job-requests |
| Base | milestone/M3 |
| Depends on | T55, T78, T84 |
| Requirements | AG-3, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Give trusted worker adapters a narrow way to call T55 operations under the exact live T78 job fence without exposing the fence to graph code.

## Scope

Private worker invocation guard and job transport under apps/worker/src/agent, tests and docs/agent-invocation-guard.md. No schema, graph, journal encryption or polling work. Preserve interactive behavior.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Support only the exact T55 read, manifest and append operations using the active job binding, invocation ID and private fence. Recheck ownership around awaits, preserve bounded deadlines and cancellation, fixed endpoint and commit-only requirements, strict JSON decoding and redacted errors. Keep credentials, tokens and fence out of returned data and graph state. Reject caller replacement of any authority field.
- [ ] Prove denial outside ownership, after release, on expired, interrupted, revoked or substituted work, and with a different invocation of the same job. Cover rollback, malformed or oversized replies and lost response. Keep the T78 verification and settlement contract intact. Document the private handoff for T98.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T78 callbacks receive only a signal and verify function. T55 requires the invocation fence in the protected transaction.

- in_progress — Bind T55 operations under T78 without exposing the private fence or job lease to graph code. Preserve interactive checks, T84 gateway opt-in and independent committed confirmation.

- in_review — PR #323 at a549e2d. Hosted run 51605840974 passed. Independent review assigned. Verify job identity, private authority, bounded requests and the real gateway under the invocation guard.

- changes_requested — Round 1 on PR #323. Require canonical T08 envelopes and a regression for outstanding writes on callback return.

- changes_requested — Fix 1 assigned at a549e2d. Validate append and reply encodings and withhold terminal settlement while an append remains ambiguous. Add both denial regressions.

- in_review — PR #323 at 43b1383. Hosted run 51609879761 passed. Independent review assigned. Round 2 covers the full guard, canonical T08 envelopes and deliberate interruption before append confirmation.

- in_review — APPROVE. Hosted run 51609879761 passed. Round 2 approved. Exact job ownership, canonical envelopes and settlement denial during outstanding writes verified.

- done — PR #323 squash-merged at 3f22707. Round 2 approved. Exact job ownership, canonical envelopes and settlement denial during outstanding writes verified.
