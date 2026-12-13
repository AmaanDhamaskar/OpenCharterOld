# M1-T38 Authorize processing and seal immutable extraction results

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T38-extraction-results |
| Base | milestone/M1 |
| Depends on | T11, T44 |
| Requirements | REC-4, REC-5, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Complete the database side of an extraction job. Follow decision 0010. The T12 worker encrypts derivatives. T39 owns human reads.

## Scope

Next migration after T44 and SQL tests, extraction contract documentation. Keep all previous migrations immutable.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Provide worker-only source retrieval using the trusted tenant, version, active lease and original actor authority, with an atomic audit before returning the encrypted original, digest and wrapped key. Never allow a privileged version. Validate identity and lease again on completion and reject stale or conflicting results.
- [ ] Publish encrypted ordered page text, proposals and optional canonical Office PDF with a successful job transition in one transaction. Store no plaintext file content or suggested values in database logs, events or tables. Validate envelope shapes and lengths, company, version and exact expected derivative set. Include explicit scanned and empty cases, duplicate completion, failure and safe retry.
- [ ] Apply RLS with all operations and role coverage to new tables. Check revoked scopes, wrong tenant and version, lease expiry, unauthorized original access, malformed envelopes, partial failure and atomicity. Document exact contracts and byte limits.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T11.

- todo — Store bounded page and proposal counts for T13 and T14 and publish the exact ordered derivatives together. See [decision 0011](../../decisions/0011-term-decisions.md).

- todo — T44 precedes T38 in the migration sequence so the directory UI can land with safe duplicate errors.

- in_progress — Executor assigned the sole migration after T44, for audited job reads and publication of immutable encrypted results. Apply decisions 0010 and 0011.

- in_review — PR #50 at 276ba37. Independent review assigned to verify audited source retrieval, result identity, lease expiry, atomic publication and replay. All 12 SQL suites passed in rollback.

- in_review — APPROVE. Hosted run 49078270774 passed. The reviewer passed 614 unit tests and all 12 SQL suites with rollback. Sequential completion replay passed. A parallel completion check is recommended.

- done — PR #50 squash-merged. Worker-only audited reads and encrypted publication ready. T13 owns the next migration. T42 can implement background transport.

- done — PR #50 squash-merged. I ran the recommended two-session replay in disposable PostgreSQL 17.12. The second completion waited for the first transaction, verified by pg_blocking_pids. Both receipts matched and exactly one result and event committed.
