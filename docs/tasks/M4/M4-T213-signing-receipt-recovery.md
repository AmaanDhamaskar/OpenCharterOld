# M4-T213 Recover the exact guest verification outcome on a fresh primary connection

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T213-signing-receipt-recovery |
| Base | milestone/M4 |
| Depends on | T42, T87, T88, T102, T112, T113, T122, T195, T197, T198, T199, T207 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Verify historical resolution by the authenticated guest lane even when a live session or a code is no longer usable.

## Scope

Private SQL installer components and tests in scripts/db/signing/, scripts/db/agent_run_authority_race.sh and supabase/tests/isolated/ plus docs/signing-code-receipts.md. Use T102 and T122 in the disposable offline PostgreSQL harness with synthetic roles and real migrated rows. Do not provision a live system, change existing grants outside the disposable harness or enable production access.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Follow T88 Code verification receipts. Use a distinct fixed entry for each supported purpose, restricted reader and separate company lock helper. Resolve the exact authenticated login and tenant from trusted workload configuration. Use a private transaction context bound to the original pinned scope, backend, top-level transaction and authenticated login. Clean up on return and rollback. Check actual effective rights and forced RLS. Give the call role no relation privileges. The reader can select only the required T112 columns under matching policy.
- [ ] Use a separate statement for the company lock and a fresh Read Committed snapshot for the exact T112 tuple including the null-safe attempt. Return only the closed outcome or unavailable. Do not touch credential, budget or artifact state. No recovery authority, credentials or browser data. Keep the T87 diagnostics fixed and the continuation single use.
- [ ] With real committed T198 outcomes test both purposes, fifth failure, aged budgets, later challenge replacement, revoked session and absent or crossed fields. Observe lock contention with commit and rollback, consecutive commands on the same backend, interrupted reads and cleanup. Prove no second effect, stale context or recovery against a different tuple.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Qualify the private historical receipt read with restricted roles before integrating worker recovery.

- in_progress — Qualify the tenant-scoped historical T112 receipt reader for the two initial purposes on disposable PostgreSQL.

- in_review — PR #618 at 49bc35b. Hosted run 52775292255 passed. Independent review assigned. Check scoped history and role policies, company locks and waiting readers on disposable PostgreSQL.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #618. Routine denial can be masked by rejection of the null frame.

- changes_requested — Fix 1 assigned at 49bc35b. Check effective EXECUTE privileges for both exact recovery functions and all forbidden roles directly. Retain runtime denials.

- in_review — PR #618 at 165c35d. Hosted run 52783145596 passed. Independent review assigned. Check both exact function signatures for all denied roles independently of runtime denial.

- in_review — APPROVE. Round 2 on PR #618. Round 2 approved. Both restricted historical lookups and all five forbidden roles passed on disposable PostgreSQL.

- done — PR #618 squash-merged at 4bcd0d9. Round 2 approved. Both restricted historical lookups and all five forbidden roles passed on disposable PostgreSQL.
