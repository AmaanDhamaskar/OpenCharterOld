# M4-T129 Serialize bounded preparation leases for initial invitations

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T129-signing-invitation-claims |
| Base | milestone/M4 |
| Depends on | T87, T88, T95, T98, T118, T124 |
| Requirements | SIG-1, SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Retain an unambiguous history of which worker can prepare each approved initial invitation. Prevent two live claims or a stale fence from being treated as current.

## Scope

One additive migration at 20261201005480 under supabase/migrations/, isolated tests under supabase/tests/ and docs/signing-invitation-claims.md. Private, inert storage only. Include the linked consent fixture and a focused two-session test under scripts/db/ using the pinned T45 network-free disposable race runner. Allow a single additional verification step in .github/workflows/verify.yml if necessary. No credential issuance, custody, dispatch, network, release of any protected material, activation, runtime access or changes to earlier migrations.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use an immutable tenant-qualified T124 intent reference for each generation-one invitation. Record a unique claim command ID, exact worker instance, strictly increasing positive fence and short absolute lease with database time after locks. Require the current eligible review and positive decision, relevant time and role checks and prevent lease overrun of the authorization. Bind any stored authority by reference to immutable evidence. No bearer, delivery address, verifier, grant copy or raw input in a claim.
- [ ] Under the T88 lock order, require fence one initially and allow takeover only after the last lease expires at a strictly consecutive fence. Prevent stale reads after waiting, owner or scope substitution, renewals of prior fences and duplicate or changed command replay. Document exact same-command recovery, remaining live authority and stage gates, and how later issuance or disposition must permanently bar takeover before activation. Storage alone grants no right to prepare, send or issue.
- [ ] Exercise multiple assignments and tenants, missing or changed bindings, live lease conflict, expiry boundary, invalid predecessor, terminal or stale review, command collision, failed transaction rollback, fixed T87 errors and retained history. Include a deterministic proof of the expired-lease transition without adding a caller-controlled production clock.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Lock the exact recipient assignment after the review and before lease history. Recheck the time window after all blocking insert checks under the same rollback boundary. Prove with two isolated sessions that a cross-company command conflict resolved by a late rollback cannot commit an expired lease. Check both linked consent grants and accounts independently.\n- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Add the T98 pre-issuance fence under the T124 intent. Keep the outbox inaccessible.

- in_progress — Implement bounded invitation claim history with the next serialized migration at 05480 and rollback-only tests. No activation.

- in_review — PR #511 at afe57e3. Hosted run 52226394122 passed. Independent review assigned. Check exact grant and account locks, the lease cap, RLS and takeover after expiry.

- changes_requested — Round 1 on PR #511. Check expiry after a conflicting insert resolves, lock the assignment and cover linked consent grants.

- changes_requested — Allow the isolated T45-style two-session proof and linked consent controls from round 1.

- changes_requested — Fix 1 assigned at afe57e3. Address all three findings, including a two-session check in the isolated disposable database and the linked approval fixture.

- in_review — PR #511 at d95865f. Hosted run 52231767958 passed. Independent review assigned. Review the assignment lock, linked grant and account checks, statement deadline and two-session rollback proof.

- in_review — APPROVE. Hosted run 52231767958 passed. Round 2 approved. The two-session test proved expiry after a blocking wait. Linked consent, assignment locking and command reuse passed.

- done — PR #511 squash-merged at 3d7d8d0. Round 2 approved. The two-session test proved expiry after a blocking wait. Linked consent, assignment locking and command reuse passed.
