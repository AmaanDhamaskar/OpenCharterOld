# M4-T161 Bind first code delivery work to its exact issued challenge

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T161-signing-code-work |
| Base | milestone/M4 |
| Depends on | T35, T42, T87, T88, T98, T118, T120, T124, T142, T147, T148, T160 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Give first redemption an immutable private code operation and issuance receipt. Use the existing invitation authorization and exact credential ancestry to select its scope.

## Scope

Migration 20261201005570 under supabase/migrations/, synthetic tests in supabase/tests/, isolated T160 fixture wiring in scripts/db/ and docs/signing-code-work.md. Storage only. No accepting worker command, application grant, browser effect, network or resend.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind an initial code operation to the exact tenant, T124 initial intent, issued T142 closure and non-null issuance, matching committed T147 dispatch, T35 challenge and opaque internal issuance command. Follow the T98 durable identity contract. Join to the immutable T124 row for the full authority, scope and mailbox references. Keep the invitation and code verifiers inside credentials. Store no browser proof, contact, code, transport content or credential-derived value in work.
- [ ] Enforce generation one, one first code operation per original issuance and unique operation, command and challenge bindings. Protect the T35 link in both directions for newly marked rows. Preserve old unmarked challenge history and its lifecycle. Enforce exact challenge parent even when two invitations share a company. Pin worker instance and custody, fence one, database-stamped issuance and transaction identity as in T147, and a fixed dispatch deadline within 30 seconds and all earlier credential, authority and custody deadlines. Allow no custody takeover or reissue. Require prior committed invitation dispatch, consumed live parent and a fresh, open initial challenge. Use database clock checks after waits and T87 fixed diagnostics.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Use isolated synthetic T160 fixtures for both families, crossed same-tenant and cross-tenant joins, missing or wrong ancestry, duplicate work, invalid times, stale challenge, rollback of incomplete pairs and history immutability. Document the required T160 lock, T155 proofs, meter, assignment and audit in the eventual single transaction, plus separate dispatch, live authority and exact receipt recovery gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Bind the initial code receipt and delivery work to the exact authorized invitation and challenge.

- in_progress — Bind immutable first code delivery work to the exact committed invitation dispatch and initial challenge.

- in_review — PR #554 at 462c0a6. Hosted run 52419389772 passed. Independent review assigned. Round 1 checks first code custody, exact invitation dispatch, challenge parent and expiry.

- changes_requested — Round 1 on PR #554. Reject generation one after an unmarked challenge has been retired.

- changes_requested — Fix 1 assigned at 462c0a6. Check full history under the exact invitation lock. Test both consumed and revoked legacy challenges on valid dispatched invitations.

- in_review — PR #554 at 123dcad. Hosted run 52425207623 passed. Independent review assigned. Round 2 checks the full history of first-code challenges under the invitation lock.

- in_review — APPROVE. Hosted run 52425207623 passed. Round 2 approved. The initial code operation requires an exact dispatched parent with no earlier challenge history.

- done — PR #554 squash-merged at f1d977e. Round 2 approved. The initial code operation requires an exact dispatched parent with no earlier challenge history.
