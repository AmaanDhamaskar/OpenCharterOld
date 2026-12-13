# M0-T03 Tenant tables, audited role policies and database role tests

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T03-tenancy |
| Base | milestone/M0 |
| Depends on | none |
| Requirements | ROLE-1, ROLE-3, ROLE-4, ROLE-5, ADM-2 |
| Security-sensitive | yes |

## Goal and acceptance criteria

Implement the five foundation tables and shared scope/role helpers per ARCHITECTURE 3–4. Exercise every table, operation and role with expected allow/deny, foreign company, anonymous and append-only checks on a real Postgres engine. Ensure no direct privilege escalation or invitation leakage. Keep new policies and tests in the same task as each table. Provide local Supabase and rollback-isolated remote test paths. Never execute reset/drop/truncate remotely. Keep SQL grants minimal, index helpers, audit changes and expose no secrets. Coordinate runner command with T01.

## Scope and permitted files

supabase/config.toml, supabase/migrations and supabase/tests, database test and migration runner under scripts/db/, database setup instructions in docs/. Stay within this scope. Follow AGENTS.md and the cited product requirements.

## Verification

Run lint, typecheck and unit tests. Run database or browser tests for affected paths. Record any bootstrap dependency explicitly and repeat all checks with the integrated workspace before merge. Follow docs/SECURITY.md section 5 on sensitive tasks.

## Log

See [build status](../STATUS.md) and the task review for lifecycle evidence.

- in_progress — Executor dispatched

- in_review — PR opened. Role suite passed on official local Supabase; review assigned.

- changes_requested — Round 1: use one local DB target and a credential-safe migration invocation. Fix executor assigned.

- in_review — Fix 962493b. Fresh round 2 reviewer assigned, including alternate-port tests.

- changes_requested — Round 2 requested a fix for ambiguous TLS options and file-based credential fallback. Fix round 2 queued.

- changes_requested — Final fix round dispatched to a fresh executor for the two credential-handling findings.

- in_review — PR #5 final fix 0d5c840 published. Round 3 assigned for independent verification.

- changes_requested — Two fix rounds exhausted. I reviewed the independent Python client and split it into T11. T03 retains the schema, role runner and deployment. Hold PR #5 for T11 integration and fresh verification.

- in_review — PR #5 at 4250161 now excludes the independently merged T11 client. Fresh security review of the narrowed nine-file diff and integrated database runner assigned.

- in_review — APPROVE. All five tables and four operations verified. The local deployment and test clients passed their TLS and rollback checks.

- done — PR #5 squash-merged with the reviewed T11 client preserved. Four rounds include the split and final verification.
