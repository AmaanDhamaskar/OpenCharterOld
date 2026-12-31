# M4-T263 Authorize and audit one current administrator export of the completed set

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | todo |
| Branch | task/M4-T263-signing-standard-admin-export |
| Base | milestone/M4 |
| Depends on | T41, T77, T87, T88, T111, T113, T135, T136, T231, T246, T261, T262 |
| Requirements | SIG-1, SIG-4, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Bind a deliberately requested export to the exact completed standard versions, historical seal identity, completion certificate and ordered evidence under current grants.

## Scope

One additive private invoker migration 20261201005840 in supabase/migrations/, isolated tests under supabase/tests/, scripts/db/ and related packages/signing/src/ fixture support, and docs/signing-standard-export.md. No public grants, storage URLs, recipient evidence release, signing, live data or production routes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Require exact live administrator session, scope, current document and sensitive evidence grants, T262 immutable publication and matching tenant, review, authorized artifacts and certificate. Preserve the historical pin through rotation. Require a distinct confirmed export request, exact operation, principal, transaction, deadlines and purpose.
- [ ] Commit T10 exported and the restricted access audit before delivery. Bind the exact permitted ordered T41 selections and T246 receipt to a confirmed original T113 exchange. Reject stale, cancelled, expired, revoked, unconfirmed, partial and crossed requests. Keep the authenticated completion head and count independent of later exports. Document fresh authority and private custody through the actual handoff.
- [ ] Use T262 with a second tenant. Test replaced or revoked grants and sessions, evidence or version swaps, extra slots, another envelope, unsigned approval, uncertain outcome, repeat request, rotation and tamper with the later journal. Verify no hidden effects on rejection.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — A separate request and current permission precede even a historical export.
