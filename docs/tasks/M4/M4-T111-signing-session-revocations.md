# M4-T111 Record explicit member signing revocations by exact Auth session

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T111-signing-session-revocations |
| Base | milestone/M4 |
| Depends on | T51, T87, T88, T95 |
| Requirements | SIG-1, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Keep signing revocation effective after local logout and session deletion without invalidating a different session or deriving authority from the browser.

## Scope

Only one new private storage migration in supabase/migrations/ beginning at 20261201005440, isolated rollback tests in supabase/tests/ and docs/signing-member-revocation.md. Inspect ADR 0059, the existing member sign-out and active-session contracts and exact Auth schema. No grants to runtime roles, settings, login changes, session deletion, browser behavior or API wiring.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Keep an immutable, tenant-scoped record of an exact user and session revoked for signing with trusted primary time and idempotent operation binding. Enforce live matching Auth ownership for a new revocation under lock. Allow a supported sign-out to remove signing access even after loss of the member's approval powers. Preserve the revocation after Auth deletion or grant change without blocking either. Reject alteration, replacement or reuse of one operation for another scope. Keep tokens, session material beyond the required IDs and mailbox data out.
- [ ] Provide a restricted internal check for a currently eligible member session under T88's compatible Auth profile. Resolve the exact tenant-qualified actor, account status, session owner, session and token deadlines, any nbf and signing revocation under the T88 locks. Keep the Auth generation gate and verified bearer/session match explicit prerequisites of the future caller. Use fresh trusted time after waits, reject nonfinite deadlines and fail closed on absence. Separate signing-session eligibility from grant authority. Use fixed failures under T87.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Test exact and other sessions, cross-company and cross-user attempts, live token with expired session, expired token with retained session, anonymous, banned, missing and deleted users, sign-out and replay, historical retention and rollback. Explain the lock order and later Auth race and revocation integration tests. No actual logout or network traffic.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Serialize after 05430. Keep logout evidence independent of mutable Auth rows.

- in_progress — Add migration 05440 for signing-specific member revocation and live session checks. Keep runtime access disabled.

- in_review — PR #496 at 077bfcb. Hosted run 52183053549 passed. Independent review assigned. Review 05440 and the deny-only revocation lookup. Activation needs the protected T88 context and scoped visibility proof.

- in_review — APPROVE. Hosted run 52183053549 passed. Round 1 approved. Durable member signing revocation survives Auth removal. Before activation replace the fail-closed eligibility setting with T88 scoped RLS visibility under a verified transaction context.

- done — PR #496 squash-merged at 0895105. Round 1 approved. Durable member signing revocation survives Auth removal. Before activation replace the fail-closed eligibility setting with T88 scoped RLS visibility under a verified transaction context.
