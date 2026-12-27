# M4-T102 Prove the signing role and tenant bootstrap design on isolated PostgreSQL

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T102-signing-role-bootstrap |
| Base | milestone/M4 |
| Depends on | T87, T88 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-7, SIG-8, SIG-9 |
| Security-sensitive | yes |

## Goal

Establish a least-privilege route to one verified transaction context without widening the existing browser, service or Agent roles.

## Scope

Only rollback-isolated qualification SQL in supabase/tests/ and docs/signing-role-qualification.md. If the ordinary Supabase runner cannot exercise the full fixture, also allow the minimum separate invocation of that same SQL in scripts/db/ and .github/workflows/verify.yml on the existing pinned, disposable, network-free PostgreSQL race image. Use its standard local initdb harness with synthetic NOLOGIN counterparts for platform roles. Require the complete fixture to run and roll back there, fail CI on a skip or failure there, and leave the ordinary Supabase ACL inventory and precise limitation visible. Preserve all existing checks. No persistent roles, real login credentials, production command functions, migrations, service activation, policy changes to existing tables, cluster-wide setting changes or grants to existing roles. Do not reset, drop or truncate. Use synthetic private fixtures only.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Using the exact T88 design, inventory effective PUBLIC and inherited grants, default EXECUTE, TEMP and CREATE on the isolated project. Identify which defaults cannot be restricted for an individual signing login and how an operator can qualify a compatible deployment without breaking existing Supabase roles. Document the distinct provisioning and runtime responsibilities. Preserve the T87 logging and startup gates.
- [ ] Exercise a minimal synthetic operation with separate scoped call and non-bypass execution principals, owner-independent FORCE RLS, explicit operation grants, pinned search paths and a protected backend and transaction context. Bind company_id throughout. Show a non-recursive context lookup and cleanup that cannot be selected by a caller-controlled GUC or role switch. Check PostgreSQL locking privileges for a shared parent. Qualify with synthetic NOLOGIN roles, a separate schema and transaction-local objects on the isolated runner. Verify all disappear on rollback. If the installed privileges cannot support the test, report the exact blocker without escalating grants. Keep all four policy operations tested on every test relation.
- [ ] Verify valid access, absent context, another tenant, another role, stale context after success and rollback, forged claims and direct relation denials. Catch failure diagnostics internally. Explain actual limitations and any precise changes T88 requires before production migrations. Test fixture changes must roll back separately from the surrounding suite.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Prove the protected transaction context and inspect inherited privileges before provisioning real service grants.

- in_progress — Prove the T88 transaction context and inventory effective privileges in a rollback-only test with synthetic NOLOGIN roles.

- in_progress — Ensure the synthetic lane proof actually runs in CI. If Supabase cannot simulate session users, use the existing network-free disposable PostgreSQL harness without changing Supabase privileges.

- in_review — PR #490 at 8cc0d12. Hosted run 52170637664 passed. Independent review assigned. Supabase exposes PUBLIC TEMP and 353 callable non-catalog routines. The full proof passed on the disposable cluster. T109 must address effective privileges.

- changes_requested — Round 1 on PR #490. The inventory omits table maintenance and sequence privileges. Behavioral denials can mask unintended column grants.

- changes_requested — Fix 1 assigned at 8cc0d12. Fix 1. Check the complete effective ACLs, including command exclusivity, from the catalog independently of RLS. Never issue destructive commands. Retain both isolated runs.

- in_review — PR #490 at fd6cbc1. Hosted run 52174836485 passed. Independent review assigned. Round 2 checks effective table, sequence, column and routine privileges separately from the RLS tests.

- in_review — APPROVE. Hosted run 52174836485 passed. Round 2 approved. Supabase ran the ACL inventory. Isolated PostgreSQL passed the full NOLOGIN test and rollback. T109 will check deployment compatibility.

- done — PR #490 squash-merged at f161f6f. Round 2 approved. Supabase ran the ACL inventory. Isolated PostgreSQL passed the full NOLOGIN test and rollback. T109 will check deployment compatibility.
