# M4-T147 Fence the first invitation dispatch with immutable attempt evidence

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T147-signing-invitation-dispatch |
| Base | milestone/M4 |
| Depends on | T34, T87, T88, T95, T98, T115, T118, T124, T129, T141, T142 |
| Requirements | SIG-1, SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Bind a single prospective SMTP invocation to a committed initial invitation and the exact custody owner. Give the private service an immutable record of the attempt for reconciliation.

## Scope

One migration at 20261201005530 in supabase/migrations/, isolated synthetic tests in supabase/tests/ and docs/signing-invitation-claims.md. Private storage and an inaccessible invoker operation only. No application grants, existing migration edits, delivery, network, live activation, challenge dispatch or transport settlement.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Record at most one immutable attempt per tenant and initial invitation intent. Bind the unique opaque dispatch ID, exact T142 issued closure command and issuance ID, live worker instance, current claim and fence, credential generation and bounded deadline. Use the existing immutable relationships where possible. Never copy a verifier, destination, bearer or message to dispatch storage. The marker is the T98 attempted evidence. It cannot attest sending, acceptance or delivery. No success journal event, authority or reusable send slot follows from the marker.
- [ ] Require T141 locked eligibility for the correct positive send or share and the exact generation-one assignment. Require a matching eligible T34 credential, issued closure with a finite live dispatch deadline, latest lease, worker and fence. Lock and recheck the invitation before the attempt under T88. Fail closed on consumption, revocation, supersession, scope change or expiry, including equality and waits on uniqueness. Use trusted database time at the final check and T87 fixed diagnostics. Keep an exact recovery lookup distinct from an attempt. Refuse a second insert even on an exact replay.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit.
- [ ] Test signing and secure send, crossed identities, wrong claim and worker, inactive account, stale authority, missing deadline, terminal closure, retired credential, time after waits, duplicate dispatch, rollback and one historical record after invalidation. Document the independent T79, source, T16, T117, in-memory custody, fresh recovery, service authorization, deployment and monotonic deadline checks required before the first SMTP call and the T98 transport observation and journal steps after it.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Use only a live issued T142 closure. Keep the original attempt for reconciliation even after a later revocation.

- in_progress — Create one durable attempted dispatch record with a live deadline under T141 and T142. No transport effect.

- in_review — PR #537 at c7993b8. Hosted run 52333780238 passed. Independent review assigned. Check one attempt per intent, recovery and deadline and revocation races.

- changes_requested — Round 1 on PR #537. Dispatch must require an already committed issuance, even with subtransactions.

- changes_requested — Fix 1 assigned at c7993b8. Guard the issuance transaction boundary in 05530, including nested saves. Use the isolated disposable PostgreSQL race harness for committed positive fixtures, preserving populated role checks. Keep the main suite rollback-only.

- in_review — PR #537 at 346d8df. Hosted run 52341015929 passed. Independent review assigned. Verify issuance in a separate committed transaction and rejection after nested savepoints.

- in_review — APPROVE. Hosted run 52341015929 passed. Round 2 approved. Migration 05530 requires committed issuance before one dispatch attempt. Expiry and revocation races, nested transaction denial and populated role checks passed.

- done — PR #537 squash-merged at 1231081. Round 2 approved. Migration 05530 requires committed issuance before one dispatch attempt. Expiry and revocation races, nested transaction denial and populated role checks passed.
