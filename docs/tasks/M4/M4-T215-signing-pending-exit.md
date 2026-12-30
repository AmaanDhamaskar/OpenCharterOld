# M4-T215 End the exact pending start or code entry on guest logout

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T215-signing-pending-exit |
| Base | milestone/M4 |
| Depends on | T35, T87, T88, T120, T155, T156, T162, T163, T166, T173, T174, T184, T195, T198, T205, T207, T212 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Allow an initiating guest to retire just their own unverified flow. Serialize the result with redemption, verification and mail admission.

## Scope

Private invoker migration 20261201005720 in supabase/migrations/, synthetic rollback and network-free disposable PostgreSQL tests in supabase/tests/ and scripts/db/, and docs/signing-code-entry.md and docs/signing-guest-start.md. Preserve T87 fixed diagnostics, deny-all table access and immutable history. No public commands, runtime grants, production access, mail dispatch or unrelated migrations.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Honor the two pending T166 shapes. On a null challenge selector lock and recheck only the exact T156 unassigned start, origin, family, key generations, binding, times and T173 proof projection under the company lock. Require the exact authenticated worker's current logout verdict from those locks. End a live start only through that checked operation. Preserve the bounded expiry cleanup and T162 live conversion rules. A stale pending request cannot fall through to an assigned flow.
- [ ] At code entry use the T184 locked transition to check the current proof generation including T212 retries. On admission irrevocably retire the source and revoke the exact T35 pending challenge in the same transaction. Fence future verification, continuation, replacement and new T174 dispatch. Respect live authority and the independent logout deadline even after challenge expiry or exhaustion where the current generation remains eligible. Preserve all existing admissions, receipts, history, counters and mail evidence. Never end a verified session through a pending request.
- [ ] Test both families with initial and rotated proofs, competing redemption or verification, crossed and replayed requests, expiry while waiting, independent flows, denied dispatch, rollback and committed retirement. Return a fixed bounded result only. Keep transient credentials out of SQL and all diagnostics. Document how T216 must establish proof and commit before any cookie expiry.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Complete both pending logout shapes under the same locks used for conversion and code entry.

- in_progress — Use 05720 to revoke only the exact pending stage after the worker proof check. Exercise both families and concurrent conversion or verification.

- in_review — PR #612 at 333a0ea. Hosted run 52746986112 passed. Independent review assigned. Check migration 05720, pending authority, RLS, race outcomes and independent deadlines.

- in_review — APPROVE. Round 1 on PR #612. Round 1 approved. Migration 05720 ends only the exact pending start or challenge. Forced RLS, race and rollback controls passed.

- done — PR #612 squash-merged at 92d36ff. Round 1 approved. Migration 05720 ends only the exact pending start or challenge. Forced RLS, race and rollback controls passed.
