# M4-T118 Give new invitations an immutable delivery reference

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T118-signing-invitation-id |
| Base | milestone/M4 |
| Depends on | T34, T35, T36, T87, T98, T112 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Allow the delivery outbox to reference one exact invitation by a public-to-the-worker opaque ID without exposing its stored verifier.

## Scope

One additive migration in supabase/migrations/ at 20261201005460, focused rollback-only tests in supabase/tests/ and docs/signing-guest-storage.md. No existing migration edits, runtime access, credential changes, new service, outbox, actual mail or deployment. No new table required.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Give each new T34 invitation a distinct opaque issuance UUID scoped to its company and bound immutably to the exact credential row and assignment. Keep the existing verifier key, parent joins, replay and lifetime rules intact. Preserve historical records without assigning fictitious delivery evidence. An existing row without an issuance ID cannot acquire one or serve as new delivery work. Document how a future exact scoped join must check purpose and nullable attempt.
- [ ] Verify issuance, collision within a company, tenant isolation, preservation through consumption and subsequent retirement, denial of edits to the immutable reference, and existing T35 and T36 behavior. Exercise the legacy transition with an isolated migration fixture or equivalent catalog and trigger assertions. Preserve T87 fixed diagnostics and revokes. Keep raw and derived credentials out of delivery identifiers.
- [ ] Recheck the four RLS operations, effective ACLs including column grants, non-bypass controls with temporary grants, constant update and unconditional delete on populated synthetic fixtures and ownership of private helpers. Check history metadata without destructive commands. Roll back the dedicated fixture separately.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Serialize after 05450. Keep invitation verifiers in the credential lane.

- in_progress — Add an immutable invitation issuance ID for new credentials at 05460. Preserve legacy rows without delivery authority.

- in_review — PR #500 at 79cef40. Hosted run 52193021504 passed. Independent review assigned. Check opaque invitation IDs, legacy history and tenant-qualified joins.

- changes_requested — Round 1 on PR #500. Include PostgreSQL 17 MAINTAIN in the effective privilege assertions.

- changes_requested — Fix 1 assigned at 79cef40. Check all four roles for MAINTAIN as in the T112 suite. Rerun on the exact change.

- in_review — PR #500 at 7d9c5de. Hosted run 52197447779 passed. Independent review assigned. Round 2 checks the invitation ID and complete table privilege list.

- in_review — APPROVE. Hosted run 52197447779 passed. Round 2 approved. Company-scoped invitation issuance UUIDs preserve legacy history. Effective privilege checks include MAINTAIN.

- done — PR #500 squash-merged at a17af0c. Round 2 approved. Company-scoped invitation issuance UUIDs preserve legacy history. Effective privilege checks include MAINTAIN.
