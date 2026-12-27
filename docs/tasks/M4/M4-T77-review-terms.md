# M4-T77 Bind the review to expiry, disclosure and exact administrator authority

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T77-review-terms |
| Base | milestone/M4 |
| Depends on | T04, T09, T30, T51, T56 |
| Requirements | SIG-1, SIG-3, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Record immutable terms for each exact reviewed revision, distinct from an administrator’s subsequent decision to send or share it.

## Scope

One additive private migration in supabase/migrations, rollback-only supabase/tests, docs/signing-review-terms.md and proposed decision 0052. No exposed RPC, message, decision, lifecycle transition, document or credential access.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind one terms record to both review identities, company, envelope, purpose, mode, exact reviewer, administrator membership and full UTC membership version. Require a finite future expiry, versioned disclosure and access logging policy, and the applicable electronic consent and private evidence retention policy references. Keep policy versions immutable and resolvable. Secure send is standard and excludes signing-only terms. Require a designated live administrator assembler only for sealed signing, with exact grant identity and version. Document how the signing service resolves the assembler for T30. No plaintext, secrets or user-provided authority.
- [ ] Verify the exact current review and applicable live administrator grants on insert. Use historical membership reservations and leave old reviews with missing terms ineligible. Define eligibility checks for the full terms including strict expiry at a trusted operation time, links, assembler scope and the T56 reviewer if applicable. Preserve retirement through replacements and terminal states. Specify which checks are mandatory in the subsequent review and authorization service.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit.
- [ ] Test all three supported profiles, crossed review and tenant identities, missing, changed and removed grants, expiry boundaries, incorrect terms for the mode or purpose, duplicate rows and historical stability. Prove the absence of any send authority.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Record who reviewed the exact terms and which assembler is permitted in sealed mode.

- in_progress — Use migration 20261201005420. Bind disclosure, expiry and exact administrator versions separately from the delivery decision.

- in_review — PR #471 at b3a6c67. Hosted run 52106896644 passed. Independent review assigned. Check grant versions, retirement, expiry, consent link eligibility and RLS for both private tables.

- in_review — APPROVE. Hosted run 52106896644 passed. Round 1 approved. Immutable policy and review terms require live grant versions, strict expiry and any exact consent link. Delivery still needs a separate decision.

- done — PR #471 squash-merged at be0dc68. Round 1 approved. Immutable policy and review terms require live grant versions, strict expiry and any exact consent link. Delivery still needs a separate decision.
