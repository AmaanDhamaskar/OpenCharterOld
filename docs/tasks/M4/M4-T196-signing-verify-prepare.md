# M4-T196 Prepare one admitted verification on the locked connection

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T196-signing-verify-prepare |
| Base | milestone/M4 |
| Depends on | T35, T42, T87, T88, T112, T163, T183, T184, T194, T195 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Return the exact live comparison inputs to the credential worker for one separately committed verification admission. Prevent an incomplete prepare from committing.

## Scope

Private invoker migration 20261201005670 under supabase/migrations/, tests under supabase/tests/ and scripts/db/, and docs/signing-verify-worker.md. Use the disposable network-free PostgreSQL harness and fixed T87 diagnostics. No runtime grants, public functions, production activation, browser or mail changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Resolve only a committed T195 admission under the exact authenticated login. Require the same initial sign or view scope, binding, generation, worker operation, current challenge and live authority. Recheck the T183 and T184 projections without allowing ordinary reuse of the slot. Take the T42 verification lock after the credential locks and require eligibility. Recheck the independent deadlines and attempt count after all waits.
- [ ] Follow the T88 paired prepare and finish protocol. Bind a SQL-generated one-use continuation to the backend, top-level transaction, authenticated login, operation and exact locked state. Fail on bare commit using a deferred check. Until T198, successful tests must roll back. Supply only T194's required locked credential projection, stored verifier, database time and deadlines to the worker. Keep the presented code and proofs outside SQL. Do not charge a failure or create a session.
- [ ] Test both real synthetic family paths, crossed tenant and login, same-transaction admission, wrong or consumed operation, duplicate prepare, budget exhaustion, challenge expiry during waits, revocation, missing finish and rollback. Check the admission stays consumed with no verification effects after failure. Document remaining trusted worker and role checks.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Prepare after separate admission and retain the locks through comparison.

- in_progress — Migration 05670. Use the T195 committed slot and lock the exact T42 budget for one T194 comparison. Reject bare commit.

- in_review — PR #593 at 0b6a104. Hosted run 52640476237 passed. Independent review assigned. Check the locked T194 projection, T42 wait and deferred guard. T199 tests synthetic integration. Restricted roles still require separate qualification.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #593. Unscoped transaction lookup and incomplete tests for the independent session deadline.

- changes_requested — Fix 1 assigned at 0b6a104. Remove or tenant-scope the preliminary lookup. Keep duplicate-prepare coverage and assert exact ceilings for both deadline orderings.

- in_review — PR #593 at fcde14f. Hosted run 52647181672 passed. Independent review assigned. Verify tenant scoping and exact session ceilings under both deadline orderings.

- in_review — APPROVE. Round 2 on PR #593. Round 2 approved. Transaction uniqueness and independent authority deadlines verified. T198 supplies finish.

- done — PR #593 squash-merged at ba55056. Round 2 approved. Transaction uniqueness and independent authority deadlines verified. T198 supplies finish.
