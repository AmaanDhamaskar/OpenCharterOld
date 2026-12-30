# M4-T224 Commit a private access receipt for the exact guest notice

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T224-signing-notice-audit |
| Base | milestone/M4 |
| Depends on | T10, T77, T79, T87, T88, T116, T120, T192, T197, T206, T207, T215, T229 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Audit release of the reviewed disclosure to the verified guest before the broker can return it. Keep a disclosure receipt distinct from document access, acceptance or signature.

## Scope

One private invoker migration 20261201005730 under supabase/migrations/, tests in supabase/tests/ and scripts/db/, and docs/signing-verified-flow.md. Reuse the disposable T199 fixture, T87 diagnostic boundary and T207 transaction pattern. No production grants or services, public entry, document delivery, consent, field or credential changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the T206 open-notice locks and a single worker proof verdict on the original transaction. Bind the exact authenticated workload, operation, backend, current session and assignment, company, envelope, both review identities, commitment, notice policy references and live authority at prepare and finish. Recheck after waits. Require independently authenticated T79 and T116 agreement on the checked scope and exact journal checkpoint before accepting the verdict. Keep cookies, secrets, notice contents and private identity out of SQL. Store only the bounded T229 keyed verifiers for subsequent commands with the exact T229 notice operation and the immutable audit. Enforce the closed permission set for the current assignment. Allow a single unambiguous active notice per verified session. Check verifier binding, purpose and permission denials.
- [ ] Write an immutable, tenant-qualified audit receipt covering the exact session and approved notice scope at a database time before the strict deadlines. Return only a bounded tentative result. Prevent unfinished commits, stale or duplicate operations and crossed replies. Record no viewed or downloaded document event for the notice alone. Neither a receipt nor recovery may authorize another release, document access, consent or signing.
- [ ] Test sign and view with real committed fixtures. Include independent sessions, changed or crossed bindings, altered checkpoint, revocation, expiry while waiting, rollback, replay and contention with logout. Check preservation of the original journal, successful verification and protected data. Document the locked worker checks and subsequent one-use release boundary.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Keep disclosure receipt history separate from document release and electronic consent.

- todo — Include T229 command verifiers in the disclosure transaction, excluding every raw proof.

- in_progress — Commit one T229 verifier set with the locked disclosure audit. Test both guest families in isolation. Reserve migration 05730.

- in_review — PR #628 at d2b24c7. Hosted run 52834871548 passed. Independent review assigned. Check migration 05730, current scope and transaction binding, isolated notice contention and tenant controls.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #628. The positive SQL fixtures do not exercise committed T79 reviews with genuine T229 proofs and independent journal history.

- changes_requested — Fix 1 assigned at d2b24c7. Extend the T199 isolated test harness including directly related private test support in packages/signing/src/. Exercise genuine T79, T231 and T229 together for both committed guest families. No production activation.

- in_review — PR #628 at 91997bf. Hosted run 52845712887 passed. Independent review assigned. Check committed T79 signer and viewer reviews through T231 journal and T229 receipt binding in addition to the original SQL controls.

- in_review — APPROVE. Round 2 on PR #628. Round 2 approved. Both isolated committed reviews passed T79, T231 and T229 checks through migration 05730. No document view or consent recorded.

- done — PR #628 squash-merged at bbc491b. Round 2 approved. Both isolated committed reviews passed T79, T231 and T229 checks through migration 05730. No document view or consent recorded.
