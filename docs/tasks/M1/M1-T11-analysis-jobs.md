# M1-T11 Durable extraction jobs and encrypted results

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T11-analysis-jobs |
| Base | milestone/M1 |
| Depends on | T05, T06, T10, T24, T37 |
| Requirements | REC-4, REC-5, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Schedule processing transactionally on new nonprivileged document versions. T38 will persist results.

## Scope

Next SQL migration and tests, job contract docs. Reuse existing vault and access functions without editing previous migrations.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use a durable company-scoped queue with safe claims, leases, bounded attempts, recovery, idempotency, status and safe errors. Constrain worker-only grants by company and exact document/version. Recheck privilege and authorization before handling. Privileged versions must never enter processing or indexing.
- [ ] Test duplicate scheduling, cross-tenant rejection, lease recovery, failure, stale leases, privilege exclusion and RLS for every operation and role. Document the exact integration points for T38 and T12. A worker must never mark an extraction successful without its encrypted results.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T09, T10.

- todo — The T37 appointments migration precedes the jobs migration.

- todo — Use decision 0010. T05 is the stable SQL write contract. T09 does not touch the schema. This task delivers the durable queue, status, worker claim, failure and retry lifecycle. The original read and encrypted result publication move to T38 and user reads to T39.

- in_progress — Executor assigned durable job scheduling and claims under decision 0010. T38 and T39 own results and authorized reads.

- in_review — PR #44 at 477ea0c. Independent review assigned for queue migration, lease fencing and current uploader authority. All eleven SQL suites passed in local rollback.

- changes_requested — Round 1. First fix executor assigned for policy isolation, backfill and concurrent claims. Include a reproducible scripts/db test against a fresh disposable local cluster. Keep original grants and migration intact. Hosted run 49064133837 passed.

- in_review — PR #44 at 7f775b5. Fresh second review assigned. The local harness verified concurrent leases and migration backfill. Five deliberately permissive policy changes were detected in rollback tests.

- in_review — APPROVE. Hosted run 49070297969 passed. The reviewer passed 483 unit tests, 11 SQL suites with rollback and the disposable backfill and concurrent lease harness.

- done — PR #44 squash-merged. The durable queue excludes privileged versions. T44 owns the next migration, then T38 completes encrypted publication.
