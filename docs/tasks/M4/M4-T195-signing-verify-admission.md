# M4-T195 Reserve an exclusive verification slot before comparing a code

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T195-signing-verify-admission |
| Base | milestone/M4 |
| Depends on | T35, T42, T87, T88, T112, T120, T155, T162, T183, T184 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Admit exactly one verification operation for an authenticated current code-entry generation. Prevent a second admission, continuation or dispatch from racing with that accepted operation.

## Scope

Private invoker migration 20261201005660 under supabase/migrations/, tests under supabase/tests/ and scripts/db/ and docs/signing-code-entry.md. Build on the reviewed T184 current state. No production grants, actual code comparison, receipt, session, application response or deployment.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Use T183 and T184 to recheck the exact initial sign or view scope, verified worker proof verdict for the same locked slot and live workload after every wait. Bind one fresh operation UUID and the authenticated login to one tenant, exact flow, assigned challenge and command generation. Consume the verify slot and retire retained continuation authority atomically. Store no browser proof, code, code-derived value, bearer or comparison verifier.
- [ ] Admission must commit separately before comparison. An unconfirmed, rolled-back or crossed admission supplies no permission to compare. Preserve retirement on any subsequent failure. While the admission is active, ordinary pending paths cannot reuse the generation. Keep the original fixed correlation only for the paired prepare and finish under live locks, and allow invalidation without reviving this slot. Preserve T42, T112, session and journal counts. Document later terminal transitions and recovery.
- [ ] Use the network-free isolated committed T163 fixtures and actual T184 rotations. Exercise both families, stale and duplicate operation IDs, two admissions for the same slot, continuation races, early or wrong-session use, rollback, changed authority, stale projections and exclusive expiry. Check T87 data-free diagnostics and denied direct access.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Follow T184 with a committed one-use verification admission.

- in_progress — Migration 05660. Match the committed T194 admission contract to the exact T184 verify transition. Preserve a path for the T196 locked prepare and T198 eligible retry without reviving a retired source.

- in_review — PR #590 at 87d2ff9. Hosted run 52622602993 passed. Independent review assigned. Check the exclusive admission, separate confirmation and permanent retirement of the consumed generation.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #590. Admitted correlation requires live locks, invalidation must persist for consumed slots and T112 receipt counts need coverage.

- changes_requested — Fix 1 assigned at 87d2ff9. Confine admitted reads to locked state, persist admission invalidation across restoration, and prove receipt counts unchanged.

- in_review — PR #590 at 0632515. Hosted run 52631835528 passed. Independent review assigned. Check committed admission, locked reads, permanent invalidation and receipt count controls.

- in_review — APPROVE. Round 2 on PR #590. Round 2 approved. Admission requires a separate commit and live locks. Authority loss permanently invalidates the admission through the T184 writer.

- done — PR #590 squash-merged at 09c545d. Round 2 approved. Admission requires a separate commit and live locks. Authority loss permanently invalidates the admission through the T184 writer.
