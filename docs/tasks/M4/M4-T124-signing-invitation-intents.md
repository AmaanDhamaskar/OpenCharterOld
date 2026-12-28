# M4-T124 Commit the initial invitation set with each new send or share approval

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T124-signing-invitation-intents |
| Base | milestone/M4 |
| Depends on | T09, T10, T34, T56, T77, T87, T88, T95, T98, T118 |
| Requirements | SIG-1, SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Create a single immutable first invitation operation per reviewed recipient in the positive decision transaction. Keep every operation inert pending the separately authorized claim and issuance commands.

## Scope

One additive migration at 20261201005470 under supabase/migrations/, isolated fixtures under supabase/tests/ and docs/signing-invitation-intents.md. No changes to applied migrations, receipt issuance, grant of runtime access, generation of credentials, dispatch, networking, resend or final confirmation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Apply T98 to new initial T95 approvals only. Bind a fresh tenant-unique delivery operation UUID to the exact initial decision, action, principal, assignment, purpose, review, mode and delivery version through immutable tenant-qualified references. Preserve the exact T56 links where applicable. Start at generation one with no predecessor or sealed attempt. Enforce uniqueness for each assignment. Record no mailbox, verifier, raw credential or protected content. Preserve historical decisions without fabricating operations.
- [ ] Create the complete ordered or parallel intent set atomically with the positive decision and T10 event. Require a nonempty, bounded, coherent recipient set and exactly one matching operation per assignment. Reject mismatched parents, duplicate, wrong-role, partial and inconsistent operations. Rejection creates no work. A later serial assignment stays ineligible until earlier signatures commit. Document prerequisite locked T79 review and recipient checks, later eligibility gates and exact replay and recovery under T88. Keep delivery inaccessible.
- [ ] Test both signing modes, parallel secure send, serial ordering, multiple assignments, tenant collisions and rejection. Demonstrate complete rollback of decision, journal and earlier intents on a later failure. Check immutable history after authority changes and fixed T87 diagnostics.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Serialize the initial outbox records after the invitation reference migration.

- todo — Check MAINTAIN with all other effective table and column privileges, as in T112 and T118.

- in_progress — Commit every new initial invitation operation with the positive decision and journal evidence in migration 05470. No dispatch or runtime grants.

- in_review — PR #502 at fac1708. Hosted run 52202383134 passed. Independent review assigned. Review atomic intent creation, history, tenant isolation and shared lock order under T95 and T98.

- in_review — APPROVE. Hosted run 52202383134 passed. Round 1 approved. Initial intents commit atomically with positive decisions. No dispatch authority. The consent link has a redundant unique index.

- done — PR #502 squash-merged at b9f341b. Round 1 approved. Initial intents commit atomically with positive decisions. No dispatch authority. The consent link has a redundant unique index.
