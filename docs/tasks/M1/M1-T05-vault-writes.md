# M1-T05 Atomic document and version writes

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T05-vault-writes |
| Base | milestone/M1 |
| Depends on | T01, T02, T26 |
| Requirements | REC-3, REC-4, REC-6, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Give the worker narrow SQL functions for company-key initialization, encrypted ingestion and appending versions.

## Scope

Next SQL migration, SQL tests and docs/vault-storage.md. Coordinate column and envelope types with T01 and T02.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Resolve concurrent key initialization to one stored wrapped key per company. Do not return key material to users. Require a worker-only grant and explicit company, actor and version on writes. Check current role/scope in the transaction. Only admin and counsel with Legal access can create privileged items. Handle idempotent retries, immutable scope and safe version conflicts.
- [ ] Validate metadata, version parentage, sizes and folder. Record append-only actor, time, source, before and after metadata events without ciphertext or document body. No direct mutations or disclosure through table grants.
- [ ] Test all callable roles, wrong tenant, invalid input, key races, duplicate or stale requests, history, privileges and transactional rollback.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — T01 merged. Wait for T02 and T26 to keep one migration owner. T05 can adapt T01 tests to tightened worker grants while retaining all constraint and role coverage. Keep the existing company lock order for concurrent membership changes.

- in_progress — Executor assigned the only active migration after T26. Preserve compatibility with reviewed envelope and event APIs. Tighten worker grants as write functions replace them.

- in_review — PR #31 at 0e4c2f4. Fresh reviewer assigned. In a separate local PostgreSQL 17.12 cluster I verified two blocked contenders. Initializers converged on one key. The competing append failed with a stale head and left exactly two versions and two events including the original.

- changes_requested — First fix executor assigned to check authorization before locking a restricted document. Scope includes an isolated local concurrency test under scripts/db and its instructions. Preserve the verified key and append races.

- in_review — PR #31 at 5117a8c. Fresh reviewer assigned for lock order and the three reproducible two-session checks.

- in_review — APPROVE. Hosted run 49051352291 passed. The reviewer passed 357 unit tests, six SQL suites and all three concurrency checks. I also verified both affirmative races independently with the local Supabase Auth schema.

- done — PR #31 squash-merged. Round 2 verified authorization before locking. Concurrent initializers converge on one key. Denied appends return the missing-document error while the row stays locked.
