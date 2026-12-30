# M4-T197 Bind the verified flow to one committed guest session

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T197-signing-verified-storage |
| Base | milestone/M4 |
| Depends on | T35, T36, T87, T88, T112, T189, T195, T196 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Preserve the exact immutable T189 verified proof projection with its session and verification evidence. Keep an independent session lifetime.

## Scope

Private invoker migration 20261201005680 under supabase/migrations/, tests under supabase/tests/ and scripts/db/, and docs/signing-verified-flow.md. Use the disposable network-free PostgreSQL harness and fixed T87 diagnostics. No runtime grants, public functions, production activation, browser or mail changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require the exact tenant-qualified T195 admission, assignment, challenge, T36 session and T112 success outcome in the same committed history. Coordinate the write order with T112. Bind the worker operation, login, source generation, original slot, trusted verification time and next generation without wrap. Store only required durable metadata and the three distinct T189 proof verifiers. Keep the T36 verifier in T36. No bearer, cookie, tab secret, code, proof, contact information or access grant.
- [ ] Validate the live parent chain on creation and enforce the T189 time rules including the precise database issue timestamp and the earlier authority limit. Preserve immutable history after session expiry or revocation. Never confuse a committed historical binding with active authorization. Keep the original proof source reconstructable after T184 rotation and retirement.
- [ ] Use synthetic fixtures with real constraints. Check both eligible families, duplicates, wrong challenge or operation, inconsistent receipt, stale time or generation, proof reuse, cross-tenant access, transaction rollback and survival across expiry and revocation. Document T198 insertion order and later read checks.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Store the successful flow binding separately from both T36 and the outcome receipt.

- in_progress — Migration 05680. Store the verified projection with T36 and T112 history. Use exact T196 operation, session timing and authenticated login.

- in_review — PR #596 at d9e4d52. Hosted run 52654361104 passed. Independent review assigned. Check T189 history, T112 receipt and T36 session under the same preparation and login.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #596. Missing controls for generation two and for the T196 deadline elapsing before binding.

- changes_requested — Fix 1 assigned at d9e4d52. Exercise a real unrotated admission through generation three and a delayed binding with live credentials.

- in_review — PR #596 at 7ed8867. Hosted run 52660036493 passed. Independent review assigned. Check generation two and the elapsed T196 cutoff independently of challenge and session expiry.

- in_review — APPROVE. Round 2 on PR #596. Round 2 approved. Verified initial and rotated generations, exact issuance time and T196 cutoff under forced RLS.

- done — PR #596 squash-merged at 0403782. Round 2 approved. Verified initial and rotated generations, exact issuance time and T196 cutoff under forced RLS.
