# M4-T148 Journal initial invitation outcomes and preserve late relay evidence

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T148-signing-invitation-settlement |
| Base | milestone/M4 |
| Depends on | T10, T12, T87, T88, T95, T98, T115, T124, T142, T147 |
| Requirements | SIG-1, SIG-2, SIG-5, SIG-7, SIG-9, SIG-10 |
| Security-sensitive | yes |

## Goal

Settle a T147 attempt as a historical observation. Bind a single accepted receipt to a verified relay handoff while preserving any earlier uncertainty.

## Scope

One migration at 20261201005540 in supabase/migrations/, synthetic tests in supabase/tests/ and the existing disposable invitation race harness in scripts/db/ and docs/signing-invitation-settlement.md. Private inaccessible invoker operation and immutable storage only. No application grants, external effects, credentials, access decisions or edits to earlier migrations.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require the T147 marker to have committed in a prior transaction, including when using savepoints. Bind each observation to the exact tenant, T124 operation, T147 dispatch and original worker and fence. Preserve the immutable generation, review, assignment, decision and issuance chain. Use a reserved command identity, trusted database timestamp and fixed outcomes. Only an accepted observation may have the separate, unique opaque local handoff receipt. Store no address, message, verifier, relay identifiers, reply text or raw diagnostics.
- [ ] Use the T88 Read Committed lock order including company first and a fresh exact lookup after serialization. Atomically append one applicable T10 delivery_unknown, delivery_failed or delivery_accepted event per observation with the authenticated service principal, exact T95 review commitment and unique protected evidence reference. Constrain the immutable event binding, sequence and digest. Use fixed T87 failures. Enforce at most one unknown and one conclusive outcome per dispatch. Allow conclusive evidence from the original invocation after unknown, retaining the latter. Reject conflicting or duplicate writes, including unknown after a conclusive result.
- [ ] Record late facts after revocation, expiry or replacement without using current eligibility to erase history or admitting a send, credential, stage transition or success under current authority. Explain the caller's separate workload and invocation attestation, T98 qualification of the exact relay outcome, protected evidence commit and T115 fresh receipt recovery with current read authority. A relay acceptance supplies no delivery, view or mailbox proof.
- [ ] Use the T147 disposable harness for prior commits and keep the shared suite rollback-only. Test denial before marker commit, success after commit, signing and secure send, crossed scopes and workers, missing dispatch, wrong fence, late confirmation, definitive refusal, contradictory evidence, exact commit recovery by identity, rollback including the journal head, no orphan journal event when a conflicting insert is skipped, and a second command competing for the same result. Prove one accepted receipt at most and exact event linkage.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Preserve unknown history and permit late facts only against the original dispatch. Keep receipt recovery independent.

- todo — Apply the T147 prior-commit rule to transport observations. Test with separate transactions on disposable PostgreSQL.

- in_progress — Settle only a previously committed dispatch. Preserve uncertainty history, journal each fact once and bind the exact relay acceptance receipt.

- in_progress — PR #540. Ensure skipped duplicate observations cannot leave journal events behind, including through ON CONFLICT DO NOTHING.

- in_review — PR #540 at 814c26b. Hosted run 52351055552 passed. Independent review assigned. Check prior committed dispatch, recovery and journal atomicity through duplicate commands, competing evidence and late observations.

- in_review — APPROVE. Hosted run 52351055552 passed. Round 1 approved. Migration 05540 binds one receipt to an accepted relay handoff after committed dispatch. Unknown history survives. The journal head update also refreshes envelope updated_at.

- done — PR #540 squash-merged at b8bfcd0. Round 1 approved. Migration 05540 binds one receipt to an accepted relay handoff after committed dispatch. Unknown history survives. The journal head update also refreshes envelope updated_at.
