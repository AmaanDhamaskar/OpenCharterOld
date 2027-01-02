# M4-T259 Record the separate administrator decision on the checked standard manifest

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T259-signing-seal-approval |
| Base | milestone/M4 |
| Depends on | T77, T87, T88, T95, T111, T113, T135, T136, T223, T231, T251, T254, T258 |
| Requirements | SIG-1, SIG-4, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Record an explicit, fresh administrator approval for the whole frozen standard set after its independent checks and before any private seal operation.

## Scope

One additive private invoker migration 20261201005810 in supabase/migrations/, isolated tests under supabase/tests/, scripts/db/ and related packages/signing/src/ fixture support, and docs/signing-standard-issuance.md. No production grants, secrets, signing key access, publication, approval closure or ledger writes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Lock the certificate scope before the envelope and attempt. Require the original T254 freeze and current authority, send decision, source and roster eligibility, frozen checkpoint, both exact signature and consent pairs for a director consent, reviewed standard scope and no superseding attempt. Use the member session and revocation profile and T87, T88 and T113.
- [ ] Require a separate authenticated human decision binding the exact checked T251 manifest and complete ordered encrypted candidate references, fresh nonce, leaf, generation and T258 supervisor and primary facts. Match the independent worker verification to the same operation, transaction, session, service identity and deadlines. Require the approved document, digest, attempt, candidate version and checked slot set for each resulting authorization. Commit one immutable decision, restricted audit, seal_authorized event and receipt atomically. Preserve the original signed prefix.
- [ ] Exercise committed synthetic T254 cases. Deny a send decision alone, a bare caller digest, swapped, missing or changed slots, competing stale approvals, wrong decision, wrong generation, grant or contact change, sign-out and expiry at commit. Resolve a lost reply only under current authority. Identify any fixture-only control, storage or human observations.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Requires a distinct sealing decision on the complete checked manifest.

- in_progress — Bind fresh administrator authorization to the full checked standard manifest and current T254 attempt. Retain both term cutoffs and the signed journal prefix.

- in_review — PR #676 at 72eb7f7. Hosted run 53221893588 passed. Independent review assigned. Independent review of migration 05810 including live authority, slot binding and recovery. Owner lookups and journal append in the isolated fixture only.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #676. Require T111 multi-account ordering and the effective deadline at recovery commit.

- changes_requested — Fix 1 assigned at 72eb7f7. Lock all applicable Auth users in ID order before the approver session. Test a different approver and delayed recovery commit with a terminal deadline guard.

- in_review — PR #676 at 33dd25f. Hosted run 53230163960 passed. Independent review assigned. Round 2 covers multi-account Auth lock order, recovery audit and delayed commit deadline. Hosted workspace passed after a Supabase startup retry.

- in_review — APPROVE. Round 2 on PR #676. Round 2 approved. Migration 05810 records a separate human seal decision with a full ordered set, multi-account locking and terminal recovery checks. Fixture uses owner Auth reads and journal append.

- done — PR #676 squash-merged at 9b66023. Round 2 approved. Migration 05810 records a separate human seal decision with a full ordered set, multi-account locking and terminal recovery checks. Fixture uses owner Auth reads and journal append.
