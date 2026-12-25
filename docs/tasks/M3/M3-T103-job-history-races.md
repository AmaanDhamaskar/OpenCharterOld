# M3-T103 Test concurrent leased and interactive journal writes on the updated schema

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T103-job-history-races |
| Base | milestone/M3 |
| Depends on | T55, T90 |
| Requirements | AG-3, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Prove the shared encrypted event writer still serializes correctly after migration 04900.

## Scope

Disposable PostgreSQL harness, concurrency fixtures and hosted verification registration, docs/agent-job-history.md. No application or database changes. Keep earlier upgrade coverage intact.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Run the shared writer installed by 04900 under overlapping authorized requests. Test exact retry and conflicting appends, including a valid interactive call racing a continuation on the same run. Verify rollback, a single committed payload per sequence, and a consistent bounded manifest. Test lease or invocation expiry during a real database wait with no late write.
- [ ] Preserve existing suites including the 04200 to 04250 upgrade scenario. Use deterministic transaction barriers, bounded waits and fictional fixtures. Suppress data and credential output. Never reset, drop or truncate.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T55 changes T08 and T59 while the existing interactive journal race tests stop at 04250. Serialize shared harness edits after T90.

- in_progress — Exercise the shared 04900 journal under overlapping interactive and leased writes. Preserve 04200 to 04250 coverage and every prior concurrency suite.

- in_review — PR #354 at 917a0a7. Hosted run 51702815981 passed. Independent review assigned. Round 1 checks real journal contention, retry, rollback, consistent prefix and expiry during a database wait.

- in_review — APPROVE. Hosted run 51702815981 passed. Round 1 approved. Verified shared journal writes under contention, rollback, pinned pages and expiry with no late append. Preserved the 04250 upgrade check.

- done — PR #354 squash-merged at 94a6fc4. Round 1 approved. Verified shared journal writes under contention, rollback, pinned pages and expiry with no late append. Preserved the 04250 upgrade check.
