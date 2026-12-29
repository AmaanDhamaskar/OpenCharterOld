# M4-T163 Issue a first guest code and assign the flow atomically

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T163-signing-first-code |
| Base | milestone/M4 |
| Depends on | T13, T34, T35, T42, T87, T88, T98, T120, T155, T156, T160, T161, T162 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Compose first redemption after credential and tab authentication. Charge one issuance and commit a challenge, assigned flow and delivery record together, or leave all state unchanged.

## Scope

One migration at 20261201005590 under supabase/migrations/, synthetic tests in supabase/tests/ and scripts/db/, docs/signing-guest-redemption.md. Private invoker commands only. No new grants, broker, actual credentials, live provider calls or activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Use T160 to lock the exact authenticated T13 invitation and unassigned T155 scope. Use the T162 admission that repeats T160 with the same checked tuple, exact returned issuance ID and worker-selected operation and command IDs. Before consumption require the credential worker to confirm T155 redeem and live checks against that exact locked result. Keep proof verification itself in the worker and document this integration boundary. Pin the exact locked tuple for the complete operation. Recheck all applicable deadlines after the last lock wait and before finish. Distinguish the T160 admission deadline, which includes invitation expiry, from the live authority bound for the new challenge after consumption. Keep pending state inaccessible to other roles and transactions.
- [ ] Accept only T42 issue allowed on the new challenge UUID. Consume the invitation once, insert the T35 verifier with its independent ten-minute maximum bounded by the flow and live authority, and bind T161 in the same transaction. Give only the minimum database-stamped facts back to the same credential worker to mint the exact T155 code-entry bundle. Require exact T162 conversion, issuance evidence and audit before commit. Use the immutable T161 operation and its tenant-qualified exact authorization, assignment, flow and challenge links as the private issuance audit. ADR 0030 defines no code issuance journal event. Leave the T10 head unchanged until the separate operation evidenced by an actual journal event. Use the T88 paired command pattern with mandatory rollback of incomplete transactions and fixed T87 errors. Never accept plaintext or expose a proof in a receipt.
- [ ] Test both initial families, duplicate commands, budget and cooldown, changed scope, deadline crossings, missing finish, forced failures after each effect, mismatched finish, retry after rollback and two competing redemptions. Cover two distinct admitted starts racing for one invitation, one start competing for two invitations and a missing worker confirmation. Verify only the winning commit can change the meter, credentials, start, assigned state and work. Use T160's network-free disposable PostgreSQL and fixed failure output. Document later role, proof, recovery, resend, dispatch and browser requirements.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Compose the guarded credential transition before service integration.

- todo — Separate private issuance evidence from later delivery events and require an exact T162 admission.

- todo — Require the worker-confirmed T160 projection and T162 protected admission on one physical transaction.

- in_progress — Compose T160, protected T162 admission, T42 meter, T35 challenge and T161 receipt with exact conversion in one transaction.

- in_review — PR #560 at 1b2c950. Hosted run 52454386889 passed. Independent review assigned. Check exact worker confirmation, atomic metering, conversion and both races.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #560. Support shorter live authority and prove command deduplication.

- changes_requested — Fix 1 assigned at 1b2c950. Use migration 05590 to extend T162 conversion for earlier worker bounds, preserve the independent invitation cutoff and prove repeated issue and command reuse denials.

- in_review — PR #560 at cc6b489. Hosted run 52459563890 passed. Independent review assigned. Round 2 checks shorter live authority, independent challenge expiry and duplicate command denial.

- in_review — APPROVE. Round 2 on PR #560. Round 2 approved. First issuance and flow assignment share one transaction with independent authority deadlines and no duplicate charge.

- done — PR #560 squash-merged at b5518ff. Round 2 approved. First issuance and flow assignment share one transaction with independent authority deadlines and no duplicate charge.
