# M1-T11 Durable extraction jobs and encrypted results

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | todo |
| Branch | task/M1-T11-analysis-jobs |
| Base | milestone/M1 |
| Depends on | T09, T10, T37 |
| Requirements | REC-4, REC-5, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Schedule processing transactionally on new nonprivileged document versions and persist encrypted page text and proposals.

## Scope

Next SQL migration and tests, job contract docs. Reuse existing vault and access functions without editing previous migrations.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use a durable company-scoped queue with safe claims, leases, bounded attempts, recovery, idempotency, status and safe errors. Constrain worker-only grants by company and exact document/version. Recheck privilege and authorization before handling. Privileged versions must never enter processing or indexing.
- [ ] Store only encrypted derivatives with immutable version linkage and restricted access. Ensure audit checks for user reads. Test duplicate processing, cross-tenant rejection, lease recovery, invalid results, privilege exclusion and RLS for every table and operation.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T09, T10.

- todo — The T37 appointments migration precedes the jobs migration.
