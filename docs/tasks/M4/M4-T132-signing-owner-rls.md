# M4-T132 Enforce row security for owners of existing signing tables

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T132-signing-owner-rls |
| Base | milestone/M4 |
| Depends on | T04, T09, T10, T21, T22, T34, T35, T36, T42, T43, T51, T52, T55, T56, T65, T71, T77, T87, T88, T95, T102, T111, T112, T124, T129 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-5, SIG-7, SIG-8, SIG-9 |
| Security-sensitive | yes |

## Goal

Complete T88 owner enforcement on the existing private Signing and linked consent tables before installing any positive lane. Keep the historical denial tests intact.

## Scope

One additive migration at 20261201005490 under supabase/migrations/, isolated tests in supabase/tests/ and docs/signing-storage.md. Limit changes to private M4 tables and their checks. No runtime grants or activation, owner changes, command functions, policy expansion, edits to past migrations or modifications to application rows.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use an explicit schema-qualified list for the 21 M4 tables through T95 that have enabled RLS without FORCE. Apply FORCE ROW LEVEL SECURITY to each, including all four linked governance_consent tables. Keep the T111, T112, T124 and T129 protections. Preserve tenant keys, policies, triggers, ACLs, ownership, current history and mandatory opt-in service gates. Document DDL lock order and rollout impact, including owner versus BYPASSRLS and migration requirements.
- [ ] Add a rollback-only inventory assertion over the full protected set. Inspect relrowsecurity and relforcerowsecurity, company_id, per-operation deny policies and effective table privileges including PostgreSQL 17 MAINTAIN and column ACLs for anon, authenticated, service_role and authenticator. Ensure inherited or PUBLIC access fails the test. Retain actual operation tests and the independent T102 non-bypass owner exercise. Use only temporary test privileges and keep them inside an independently rolled back fixture block.
- [ ] Run all migrations and role, append, guest and consent suites on isolated fixtures. Confirm that the correct privileged setup and race runners still operate and unauthorized callers remain denied. Report any incompatibility without weakening protections or granting new rights.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The inventory at ff34dcb found 21 tables predating T88 owner enforcement. Apply it after T129 and before private lane access.

- todo — Corrected the consent subtotal. Four consent tables and 17 signing tables through T95 require owner enforcement.

- in_progress — Enforce owner RLS on all 21 earlier tables in migration 05490 and test the full 25-table inventory through T129.

- in_review — PR #513 at 4812e36. Hosted run 52238328898 passed. Independent review assigned. The race test now reuses the migrated schema through 05490. All signing concurrency tests passed.

- in_review — APPROVE. Hosted run 52238328898 passed. Round 1 approved. Migration 05490 forces owner RLS for the 21 earlier tables. All 25 protected tables and the concurrency suites passed independent verification.

- done — PR #513 squash-merged at 103e904. Round 1 approved. Migration 05490 forces owner RLS for the 21 earlier tables. All 25 protected tables and the concurrency suites passed independent verification.
