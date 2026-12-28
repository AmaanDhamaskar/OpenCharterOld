# M4-T135 Pin the qualified Auth profile for member signing transactions

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T135-signing-auth-generation |
| Base | milestone/M4 |
| Depends on | T87, T88, T109, T111, T132 |
| Requirements | SIG-1, SIG-4, SIG-7, SIG-8, SIG-9 |
| Security-sensitive | yes |

## Goal

Keep the member lane closed until the provisioner attests the supported T88 Auth deployment. Make profile changes conflict with in-flight authorizations.

## Scope

One additive migration at 20261201005500 under supabase/migrations/, isolated SQL tests under supabase/tests/ and docs/signing-auth-generation.md. Only private storage and invoker checks for the qualified Auth generation. No effective runtime grants, enabling the lane, credential material, external calls, changes to Auth, sign-out, membership behavior or earlier migrations.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind each company generation to the exact deployment, pinned Auth v2.200.0 build, effective supported session policy, configured issuer and database identity through explicit bounded evidence commitments. Exclude secrets, URLs, user identifiers and free-form configuration. Preserve immutable history, allow only a one-way disable and strictly consecutive new generations after disable, and prevent concurrent active profiles, substitution or reenabling an old one. Use trusted database time, Read Committed, fixed T87 diagnostics and no PUBLIC or application helper access.
- [ ] Require the exact expected generation and commitments in a locked check. Take a shared lock on the active generation before company, grant and Auth locks. Recheck after waits and hold through commit. Ensure disabling conflicts with this lock. Document the single-deployment rollout including closing admissions, disabling and draining all companies before any underlying change, startup comparison and independent provisioner verification. The database cannot attest an external Auth configuration by itself.
- [ ] Test configured and absent evidence, incompatible policy, mixed or stale identity, malformed commitments, company mismatch, duplicate or skipped generation, disable and replacement, retained history, rollback and lock semantics. Keep the T111 eligibility and revocation contract intact. Exercise actual lock contention in T137.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Pin the T88 member generation before wiring sign-out or release.

- in_progress — Record exact Auth profile generations and require a shared lock before the member eligibility checks. Migration 05500 only.

- in_review — PR #516 at bb4d2fb. Hosted run 52243953372 passed. Independent review assigned. Verify 05500 controls and shared lock with T111 before the T137 race suite.

- in_review — APPROVE. Hosted run 52243953372 passed. Round 1 approved. Shared Auth generation lock and per-company evidence verified. T137 covers independent connections.

- done — PR #516 squash-merged at 8530f8a. Round 1 approved. Shared Auth generation lock and per-company evidence verified. T137 covers independent connections.
