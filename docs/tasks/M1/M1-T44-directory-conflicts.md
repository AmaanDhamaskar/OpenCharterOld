# M1-T44 Keep directory names out of conflict diagnostics

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T44-directory-conflicts |
| Base | milestone/M1 |
| Depends on | T11, T26, T36 |
| Requirements | REC-2, REC-6, ROLE-3 |
| Security-sensitive | yes |

## Goal

Address the T32 privacy finding in the database layer before enabling the directory UI. PostgreSQL can include the conflicting name in a native unique violation. The local project uses default error verbosity and error logging.

## Scope

One new migration following T11, SQL regression tests and directory contract documentation. No edits to prior migrations, UI or grants beyond preserving existing restrictions.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Return a fixed, name-free duplicate error with SQLSTATE 23505 for matching normalized names on create or rename of people and organizations. Preserve duplicate protection during concurrent writes and current authorization, tenant checks, revision handling and atomicity. Do not classify unrelated errors as name collisions.
- [ ] Use synthetic data and caught exceptions to inspect diagnostic fields without printing them. Test duplicate create and rename for both RPCs and confirm no conflicting row change or event. Preserve ordinary success, stale and denied cases. Document the safe result and deployment logging prerequisites. Never log a credential or personal data.
- [ ] Add a reproducible log regression using only a fresh disposable local database, synthetic fixtures and parameterized RPC calls or equivalent. Verify the duplicate failure path in server logs without printing any log contents or credentials. Exercise both create and rename. The harness must never change logging or data in a running developer database.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — T32 review exposed a native duplicate-name error path. Queue the next migration after T11. Require this fix before integrating T32.

- todo — T32 review confirmed that the existing T26 save RPC included a synthetic duplicate name in the disposable PostgreSQL error detail. The web response already discards the raw error. Queue after T11 and require the diagnostic fix before T32 merges.

- todo — T11 merged. First in the migration queue. T32 review confirmed native duplicate errors put a synthetic name in the database log. Require the fix and log regression before T32 integration.

- in_progress — Executor assigned the next migration after T11 and a disposable local log regression. Coordinate T32 integration only after independent approval and CI.

- in_review — PR #49 at 45e0392. Fresh independent review assigned to verify the four log regressions, error mapping and rollback guarantees.

- in_review — APPROVE. Hosted run 49075954737 passed. The reviewer passed all 11 rollback suites and confirmed the four duplicate create and rename failures left database logs free of submitted names.

- done — PR #49 squash-merged. Verified the log fix with bound parameters and parameter logging disabled. Integrate into T32 before review. T38 owns the next migration.
