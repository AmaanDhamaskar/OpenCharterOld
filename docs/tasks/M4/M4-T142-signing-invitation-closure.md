# M4-T142 Close an initial invitation claim when its credential commits

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T142-signing-invitation-closure |
| Base | milestone/M4 |
| Depends on | T34, T77, T87, T88, T95, T98, T118, T124, T129, T132, T141 |
| Requirements | SIG-1, SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Record one immutable result for a generation-one intent. Make an issued invitation permanently close preparation to further claims, even after loss of custody. Cover terminal closure without issuance.

## Scope

One additive migration at 20261201005520 under supabase/migrations/, synthetic rollback-only tests in supabase/tests/ and docs/signing-invitation-claims.md. Private storage and an inaccessible invoker helper only. No grants, live credentials, production entry point, network, dispatch, supersession, runtime activation or editing earlier migrations.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Under the T88 lock order bind a single immutable result to the exact tenant, initial intent, latest claim, fence and worker. Use a unique command UUID and trusted database time. Reference only the opaque T118 issuance ID for a credential. Keep expiry, assignment, purpose, role, mode and review tied to the exact T124 intent. Permit a closed set of terminal pre-issuance outcomes without a credential. Neither outcome can be rewritten, replaced, or followed by any new claim. Check closure after the company lock and any waits, in both directions.
- [ ] For the issued outcome require a new T34 row created with the result in one atomic operation. Prevent attaching an existing credential, including one with matching scope or a legacy null ID. Preserve existing T34 tests and denials. Use T141 to recheck the positive decision, grant versions, active accounts, terms, eligible stage and live current lease to T129 standards under locks. Enforce the exclusive review deadline and 24-hour ceiling on invitation expiry. Bound any dispatch deadline by the current lease, all applicable deadlines and T98. Recheck time after waits including unique conflicts. Failures must roll back both writes. Use fixed T87 diagnostics.
- [ ] Test initial signing and secure send, wrong worker, purpose or assignment, later serial slot, stale grant and lease, crossed tenant, expired and mismatched inputs, command collisions, failure rollback, exact receipt recovery and permanent takeover refusal after closure. Document all remaining live authority, T79 and T16 checks, custody, audit, authorization, outcome recovery and fresh dispatch gates. Keep all execution denied to application identities.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Close the T129 preparation path atomically. Activation still requires the private service and audit transaction.

- in_progress — Close the exact generation-one intent on issuance or terminal disposition. Check latest fence, current worker and time after waits in 05520.

- in_review — PR #533 at 7213109. Hosted run 52317841429 passed. Independent review assigned. Check the reciprocal T34 link, closure under concurrent claims, expiry after waits and denial of application access. T147 requires a dispatch deadline.

- changes_requested — Round 1 on PR #533. Terminal closure can check stale time after a wait. Test both lock orderings through 05520.

- changes_requested — Fix 1 assigned at 7213109. Sample database time after the required reads and waits. Include the isolated T129/T141 scripts/db/ race harness and cases in test scope. Prove relation and uniqueness waits and closure visibility under contention.

- in_review — PR #533 at 7cf8c84. Hosted run 52325764986 passed. Independent review assigned. Fix 1. Check deadline sampling after the reads and both closure and claim orderings through 05520.

- in_review — APPROVE. Hosted run 52325764986 passed. Round 2 approved. Migration 05520 closes initial claims atomically. Both lock orderings and expiry after relation and unique command waits passed.

- done — PR #533 squash-merged at 0b4625f. Round 2 approved. Migration 05520 closes initial claims atomically. Both lock orderings and expiry after relation and unique command waits passed.
