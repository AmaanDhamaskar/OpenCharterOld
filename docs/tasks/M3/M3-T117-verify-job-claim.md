# M3-T117 Verify the complete claim against a live job lease

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T117-verify-job-claim |
| Base | milestone/M3 |
| Depends on | T30, T68, T77, T85, T107 |
| Requirements | AG-3, AG-5, AG-9 |
| Security-sensitive | yes |

## Goal

Let the worker confirm the exact attempt and expiry of a claim before handing work to T58 callbacks.

## Scope

Migration 05170, isolated database tests and docs/agent-job-claims.md. No worker changes, queue mutations, new tables or expansion of human grants.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Expose a narrow service-only check using existing T77 and T30 authority. Verify company, run, job, exact token, kind, nullable decision ID, attempt and lease expiry at full precision against a committed current lease under lock. Require current authority and check expiry after waits. Return only an unambiguous success receipt, never the lease token or digest. Document exact arguments for T58 and T38.
- [ ] Use disposable rollback tests for both sweep kinds and action resumes. Cover wrong company, run, job, token, decision, kind, attempt, later and earlier expiry including microseconds, stale authority, expired and reclaimed leases, nulls and denied roles. Confirm that verification does not transition any job or run.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T58 review identified that T77 verifies active ownership but its public receipt omits the decision job attempt. A separately checked claim avoids a breaking change to T77.

- in_progress — Add a service-only check of the exact claim, including attempt and lease expiry, without changing the job. T58 will verify it before dispatch.

- in_review — PR #341 at 4913058. Hosted run 51670770382 passed. Independent review assigned. Round 1 verifies exact committed lease fields to microseconds for both sweep kinds and decision jobs.

- in_review — APPROVE. Hosted run 51670770382 passed. Round 1 approved. Migration 05170 verifies the complete current claim under T77 locks and rejects one-microsecond differences. T58 calls it before acquisition.

- done — PR #341 squash-merged at 8c52544. Round 1 approved. Migration 05170 verifies the complete current claim under T77 locks and rejects one-microsecond differences. T58 calls it before acquisition.
