# M4-T174 Fence the first guest code dispatch after confirmed issuance

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T174-signing-code-dispatch |
| Base | milestone/M4 |
| Depends on | T35, T42, T87, T88, T98, T141, T147, T148, T161, T162, T163, T173 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Record the one allowed attempt for a first code by its original custody owner. Give the original live worker a separate exact lookup for uncertain commit recovery.

## Scope

Migration 20261201005610 under supabase/migrations/, synthetic tests in supabase/tests/ and scripts/db/ and docs/signing-code-work.md. Private invoker commands only. No grants, mailbox opening, SMTP, resend, transport observations or deployment.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require the exact T161 work from a prior committed top-level transaction. Bind tenant, operation, command, challenge, service principal, original worker instance, custody owner, fence and generation. Use the T162 flow and T163 issuance links. Record an immutable unique opaque dispatch identity and database time and transaction identity. Do not copy any credential, proof, address or message into attempt storage. Prevent reuse of a dispatch UUID across invitation and code attempts for that tenant, including concurrent writers. Keep identifier resolution scoped to the operation and kind.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Reuse T141 and the T88 ordered credential locks. Recheck exact live review and authority, consumed eligible invitation, invitation dispatch status, active unconsumed challenge below the failure limit, current assigned flow and immutable receipt. Check every applicable deadline again after waits, including uniqueness waits, with fixed T87 failures. Keep the exclusive dispatch deadline bound to original custody. No successor may take over the slot.
- [ ] Reject even exact duplicate marking. Recover only the original marker with a fresh authorized lookup. Preserve historical evidence on invalidation. Document the independent T79, T117, mailbox, source, release, workload, custody, deadline and invocation checks before SMTP, after a confirmed commit. A marker alone confers no send, acceptance, journal success, verification or session.
- [ ] Use T163's network-free harness for signer and viewer controls, missing or same-transaction issuance including savepoints, crossed operations, other tenants, changed grants, retired or consumed credentials, custody loss, expiry during waits, rollback, uncertain commit lookup and competing marker claims. Preserve all existing races.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Require a committed issuance and one live original custody owner before the code dispatch marker.

- in_progress — Reserve 05610 for the first code dispatch marker and exact recovery after committed issuance.

- in_review — PR #576 at caaaa7e. Hosted run 52534251257 passed. Independent review assigned. Review immutable code dispatch, shared identifier reservation, recovery and contention.

- in_review — APPROVE. Round 1 on PR #576. Round 1 approved. Prior committed issuance, unique dispatch identity, original custody and exact historical recovery verified.

- done — PR #576 squash-merged at 6101b72. Round 1 approved. Prior committed issuance, unique dispatch identity, original custody and exact historical recovery verified.
