# M4-T56 Link a consent revision to the exact two reviewed signer assignments

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T56-consent-review-links |
| Base | milestone/M4 |
| Depends on | T55, T51, T21, T09, T65 |
| Requirements | GOV-3, SIG-1, SIG-2, SIG-8, REC-10 |
| Security-sensitive | yes |

## Goal

Prevent an unrelated envelope, contact or recipient from supplying the signature for a required director.

## Scope

One additive migration in supabase/migrations with rollback-only supabase/tests and docs/signing-consent-links.md. Bind the T55 requirements, T51 contact history and existing immutable reviewed resources to the T27 projection. No new public grants, dispatch, contact decryption, receipt collection, closure or ledger mutation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use immutable company-qualified links between one approval revision and a specific signing envelope review, the exact director and approved appointment, active contact revision and evidence, reviewed signer assignment and separate delivery copy. Keep each assignment and director unique within the review. Reject inconsistent subjects, contacts from another person, unauthorized review substitutions and viewer-only use. Preserve prior review links through withdrawal or re-review while requiring fresh bindings for a changed review.
- [ ] Require the complete exact roster and approved document versions for eligibility. Fail closed on incomplete or changed assignments. Document what the later service must load and recompute via T27, including trusted dates, current authority, exact mailbox spelling and the full T16 grant check before every effect. Never use historical linkage alone for authorization.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit.
- [ ] Test serial and parallel reviews, incorrect assignments, withdrawn and substituted contacts, duplicated or missing requirements, cross-tenant links and preserved historical links. Reuse existing protected wrappers without real data.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Bridge administrative authority and reviewed recipient identity before collecting confirmations.

- todo — Also depends on M4-T65. Resolve all immutable document bindings before linking an envelope.

- in_progress — Link the T55 director requirements and T65 source versions to both reviewed assignments and exact contact bindings. Require T66 verification before signing use.

- in_review — PR #455 at 3a50bad. Hosted run 52070583950 passed. Independent review assigned. Check current review, appointment and contact bindings under lock, complete source and assignment sets and replacement history.

- changes_requested — Round 1 on PR #455. The old review link can revive after an unlinked successor is selected. Two tests can fail on unrelated constraints.

- changes_requested — Fix 1 assigned at 3a50bad. Prevent reuse of retired review links, including interim pointer changes. Prove the exact declaration foreign key rejects both negative fixtures.

- in_review — PR #455 at 4fc38a8. Hosted run 52074176522 passed. Independent review assigned. Round 2 checks retirement across unlinked successors, pointer resets and terminal changes plus exact declaration denial fixtures.

- in_review — APPROVE. Hosted run 52074176522 passed. Round 2 approved. Exact two-director links stay retired across pointer resets and unlinked successors. Commitment and live authorization checks remain required.

- done — PR #455 squash-merged at 5e19005. Round 2 approved. Exact two-director links stay retired across pointer resets and unlinked successors. Commitment and live authorization checks remain required.
