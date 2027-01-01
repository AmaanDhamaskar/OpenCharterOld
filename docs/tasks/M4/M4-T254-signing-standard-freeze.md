# M4-T254 Freeze one standard finalization attempt after all signatures commit

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T254-signing-standard-freeze |
| Base | milestone/M4 |
| Depends on | T56, T71, T77, T79, T87, T88, T95, T116, T231, T249, T250, T251, T253 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Bind one immutable preparation for standard candidate creation to the current fully signed review and its exact checkpoint before processing any artifacts.

## Scope

One additive private invoker migration 20261201005800 in supabase/migrations/, tests under supabase/tests/ and scripts/db/ and directly related private test fixtures under packages/signing/src/ and docs/signing-standard-freeze.md. No certificate operation, administrator sealing approval, publication, Governance closure, production activation, ledger mutation or public grants.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Require the live approved T95 decision, eligible current envelope, all T56 and T77 authorities, exact T71 set, applicable director contacts, original verified recipient identities, committed T249 confirmations and evidence and T234 consent pairs at the exact checkpoint. Require independent T79 and T231 verdicts bound to this physical transaction under T87, T88 and T113. Reject unsupported links and modes.
- [ ] Record the immutable authorized inputs, scoped private access audit, fresh attempt and exclusive fence for one standard set. Preserve the frozen journal count and head across later events. Bind exact roles, workload, transaction, operation and deadlines. Resolve competing attempts deterministically and ensure expiry or supersession prevents further use. Keep expensive PDF work outside locks. Require a separately recorded exact human sealing decision on the later T251 manifest before issuance.
- [ ] Use T253 and independent committed cases. Prove no freeze after a single signature, a one-winner race after both, rollback, late commit, actor and contact changes, missing receipts, wrong journal, supersession and replay. Keep the approval pending and outputs private.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Pin every input for private standard finalization before the separate sealing authorization.

- todo — Use T253’s committed director fixture for the freeze and T251 contract checks.

- in_progress — Freeze the current standard review, exact committed signatures and authenticated journal once under live locked authority for candidate preparation.

- in_review — PR #670 at f0132cd. Hosted run 53185553234 passed. Independent review assigned. Check live authority, immutable signed prefix, one attempt per review, transaction evidence, ordered locks and private access controls.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #670. Require current civil-date eligibility of both directors and distinct send and freeze identities.

- changes_requested — Fix 1 assigned at f0132cd. Check both inclusive terms using the trusted applicable zone, cover commit and later fence use, and reject colliding T251 identities without consuming a reservation.

- in_review — PR #670 at 29a636f. Hosted run 53201155530 passed. Independent review assigned. Round 2 checks the first inclusive term cutoff, independently attested jurisdiction and distinct T95 operation identity.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #670. No test forces the appointment term to shorten both requested deadlines.

- changes_requested — Fix 2 assigned at 29a636f. Isolate a deterministic earlier first cutoff in disposable fixtures. Verify both stored caps, commit and fence denial at equality. Keep production time and original positive journey intact.

- in_review — PR #670 at 67eea75. Hosted run 53208046393 passed. Independent review assigned. Round 3 checks both stored deadlines, commit and later fence rejection at the earlier appointment cutoff using a disposable clock fixture.

- in_review — APPROVE. Round 3 on PR #670. Round 3 approved. One preparation per review, attested jurisdiction, both director terms and distinct send and freeze IDs. Verified both deadlines and denials at a synthetic midnight in isolated PostgreSQL. Independent rerun 164780488543 passed.

- done — PR #670 squash-merged at d4b0b2d. Round 3 approved. One preparation per review, attested jurisdiction, both director terms and distinct send and freeze IDs. Verified both deadlines and denials at a synthetic midnight in isolated PostgreSQL. Independent rerun 164780488543 passed.
