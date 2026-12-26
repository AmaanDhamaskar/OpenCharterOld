# M3-T123 Verify committed closure history under the initiating grant

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T123-history-action-receipts |
| Base | milestone/M3 |
| Depends on | T100, T101, T105, T107, T114, T121 |
| Requirements | AG-5, AG-6, AG-9, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Let the worker verify attributable closure receipts for the original proposer after sessions end and the run settles.

## Scope

Migration 05220 after T121, rollback tests and docs/agent-history-actions.md. One narrowly scoped read-only service capability for T106. Preserve T100 reviewer rights, T101 leases, T114 pending checks and direct table denials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require T105 under a verified current session of the initiating actor with the exact original grant and Compliance closure binding. Match the root proposal to the registered request. Bound the result and check the whole immutable replacement lineage, exact obligation, tenant, evidence versions and current nonprivileged eligibility at every step. Recheck authority after waits. Reject gaps, truncation and cross-run substitutions.
- [ ] Return only the receipt fields T106 needs to distinguish proposals, decisions, deciding actors and committed executions, including the exact action, review, replacement, job state and incremented obligation revision when applicable. Support an independently decided replacement. Never infer execution from approval or run state. No session IDs, lease credentials, document contents, new writes or authority to act.
- [ ] Cover paused, expired, rejected, edited, cancelled and executed outcomes, grant and session changes, separate reviewers, terminal runs, ineligible evidence, tenant isolation, denied roles and missing or mismatched identities. Verify rollback and read-only behavior.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T100 requires the original reviewer session, T101 requires a lease and T114 confirms pending actions only. None can verify historical outcomes for a returning proposer.

- in_progress — Implement migration 05220 to verify attributable closure outcomes under the initiating grant, including independent replacements.

- in_review — PR #360 at 01e4849. Hosted run 51722703918 passed. Independent review assigned. Verify the chain limit, exact eligibility and attributable outcomes for returning proposers.

- changes_requested — Round 1 on PR #360. Verify session expiry during the evidence read and success at the full 32-action boundary.

- changes_requested — Fix 1 assigned at 01e4849. Use an observed lock wait in disposable Postgres and assert all 32 ordered actions. Dedicated scripts/db tests and minimal registration in the existing job history race harness are in scope.

- in_review — PR #360 at b8766c6. Hosted run 51727929046 passed. Independent review assigned. Round 2 verifies delayed evidence reads and both sides of the 32-action limit.

- in_review — APPROVE. Hosted run 51727929046 passed. Round 2 approved. Verified receipt ordering through 32 actions, denial at 33 and session expiry while blocked on evidence.

- done — PR #360 squash-merged at 5449133. Round 2 approved. Verified receipt ordering through 32 actions, denial at 33 and session expiry while blocked on evidence.
