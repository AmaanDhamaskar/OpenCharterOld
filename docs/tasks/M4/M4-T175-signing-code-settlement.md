# M4-T175 Journal first code relay outcomes against the exact dispatch

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T175-signing-code-settlement |
| Base | milestone/M4 |
| Depends on | T10, T87, T88, T98, T115, T119, T148, T161, T174 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Retain late and uncertain transport evidence for the first verification code, including exact receipt recovery without granting guest authority.

## Scope

Migration 20261201005620 under supabase/migrations/, tests under supabase/tests/ and scripts/db/, docs/signing-code-work.md and the linked journal-head note in docs/signing-invitation-settlement.md. No application grants, live activation, network or edits to applied migrations.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require a T174 dispatch from a prior top-level transaction. Bind the exact tenant, code operation, command, dispatch, original invocation, generation, worker and fence with immutable tenant-qualified links. Follow T148 for fixed observations, receipt identity, service principal and unique protected evidence. Distinguish code observations from invitation observations even if called with overlapping coordinates. Store no credential, mailbox, message, transport text or relay identifier.
- [ ] Use T88 Read Committed company-first serialization with fresh lookups. Atomically append the matching T10 delivery_unknown, delivery_accepted or delivery_failed event and bind the exact T95 commitment, sequence, digest and trusted time. Allow one unknown then at most one conclusive observation and a unique local handoff receipt only for accepted. Use T87 fixed failures. Record late evidence even after invalidation. Explain the envelope updated_at change when advancing the journal in both settlement docs.
- [ ] Prove exact authorized evidence lookup after commit, missing or uncommitted marker denial, conflicting outcomes, competing observations, late acceptance or refusal, both initial families, crossed invocation, rollback, conflict skips without orphan events and denial of any second receipt. Use T174's disposable fixtures. Keep live authority separate from historical fact. Document outstanding private relay attestation, protected evidence and T115 release requirements.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Record relay evidence separately from mailbox verification.

- in_progress — Reserve 05620 to record late and uncertain relay outcomes against the original code dispatch.

- in_review — PR #579 at e8d847c. Hosted run 52542265155 passed. Independent review assigned. Check exact observation and receipt linkage, late evidence and conflict handling.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #579. Keep invitation and code journal events, evidence and receipts distinct.

- changes_requested — Fix 1 assigned at e8d847c. Bind each event to one dispatch and kind. Reserve evidence and receipt identities across kinds and test both orders with rollback.

- in_review — PR #579 at caaa977. Hosted run 52549801961 passed. Independent review assigned. Round 2 checks shared event, evidence and receipt reservations across both delivery kinds.

- in_review — APPROVE. Round 2 on PR #579. Round 2 approved. Migration 05620 binds journal events, evidence and receipts to one delivery across both kinds.

- done — PR #579 squash-merged at 3c3e18a. Round 2 approved. Migration 05620 binds journal events, evidence and receipts to one delivery across both kinds.
