# M4-T234 Commit explicit electronic consent before a separate signature

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T234-signing-consent-receipt |
| Base | milestone/M4 |
| Depends on | T10, T77, T79, T87, T88, T116, T224, T229, T230, T231, T233 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Record one verified signer's explicit affirmative choice for the exact disclosed revision and assigned documents, as a prerequisite to a separately confirmed signature.

## Scope

One additive private invoker migration 20261201005750 in supabase/migrations/, tests under supabase/tests/ and scripts/db/ and docs/signing-electronic-consent.md. No public access, activation, grant changes, document responses, signature, stage advancement or completion.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T233 locks for consent. Require the same T224 disclosure and affirmative versioned T230 command. Bind the T229 worker verdict, T79 verified review, T231 journal checkpoint and eligible signer stage to the original operation, authority, session, exact workflow, transaction, authenticated worker and strict deadline. Prevent unfinished commits and crossed replies. Recheck current eligibility, review and time after waits. No raw proof or credential in SQL.
- [ ] Atomically record the immutable tenant-qualified T116 consent receipt and T10 consented event with the assignment as principal, exact review commitment, explicit acceptance, notice version, exact signer, verification and disclosure references, ordered assigned versions, evidence ID, trusted event time and sequence. Serialize competing submissions. Keep confirmations tied to the approved review and current verified identity. Prevent duplicate effects, cross-session adoption and stale history. A receipt cannot authorize a signature or release.
- [ ] Use real committed fixtures and test both routing modes, viewer denial, assignment and receipt substitutions, missing or false acceptance, prior consent, concurrent replay, rollback and logout or expiry while waiting. Check the exact new head, receipt and event, preserved disclosure and independent flows. Document the worker's required committed reply and separate signature checks.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Bind consent to the exact disclosed set and verified signer in the journal.

- in_progress — Use T233 in migration 05750 to commit the exact electronic consent receipt with T10. Extend isolated committed fixtures and test both routing modes, races and RLS.

- in_review — PR #637 at 89cc46b. Hosted run 52872835002 passed. Independent review assigned. Check transaction binding, exact verified signer and review, journal atomicity, replay and isolated RLS on both standard routing modes.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #637. Keep deadline enforcement deferred through commit. Test late commit rollback, both parallel signers and serial predecessor denial.

- changes_requested — Fix 1 assigned at 69ec5cd with T247 integrated. Require late commit rollback and exercise parallel and serial eligibility with the committed signer flows.

- in_review — PR #637 at 07a26a5. Hosted run 52881863792 passed. Independent review assigned. Verify late commit rollback and independent routing on the disclosed signers and viewer.

- in_review — APPROVE. Round 2 on PR #637. Round 2 approved. Confirmed both parallel signers, serial gating, viewer denial and atomic rollback after late commit.

- done — PR #637 squash-merged at cdb6de6. Round 2 approved. Confirmed both parallel signers, serial gating, viewer denial and atomic rollback after late commit.
