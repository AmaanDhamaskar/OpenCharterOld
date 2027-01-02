# M4-T260 Fence each standard seal operation and retain the private issuance receipts

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T260-signing-seal-slots |
| Base | milestone/M4 |
| Depends on | T37, T40, T41, T87, T88, T113, T231, T251, T254, T258, T259 |
| Requirements | SIG-1, SIG-4, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Keep the exact CMS result and canonical token measurement under one live authorization and single owner for each slot. Keep partial results private.

## Scope

One additive private invoker migration 20261201005820 in supabase/migrations/, isolated tests under supabase/tests/, scripts/db/ and related packages/signing/src/ fixture support, and docs/signing-standard-issuance.md. No public grants, key access, real CMS issuance, publication, approval closure or ledger changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Preserve T259 ordering. At claim, before each slot operation or recovery, and at settlement, lock and check the live T254 attempt, T259 administrator decision, T258 generation and supervisor, exact approved T251 slot and T87, T88 and T113 exchange. Resolve the digest only from recorded authority. Serialize owner, expiry and supersession. Hold no database locks across native work.
- [ ] Bind the verified issuer's bounded CMS result, exact covered and canonical token measurements, leaf, version, manifest and slot to the original operation. Commit the immutable receipt, private staged result and T10 seal_issued event together. Resolve an ambiguous outcome without a second receipt. Limit recovery to that same live authorized attempt. Require the complete exact set and a committed sensitive access audit before any internal assembly access.
- [ ] Exercise both slots of a committed T259 case, racing claim, lost receipt acknowledgement, wrong owner and slot, expired grant, stale generation, aborted and partial sets, changed CMS or token and failed second slot. Test no release to recipients or administrators. Distinguish fixture CMS observations from native verification and deployment custody.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — No private issuer result can reach a recipient or a partial publication.

- in_progress — Implement migration 05820. Fence private per-slot issuance and assembly access under T259 authority. Exercise both slots and recovery on isolated PostgreSQL.

- in_review — PR #679 at 40f93aa. Hosted run 53238194330 passed. Independent review assigned. Verify 05820 through confirmed commit, distinct assembly authority, slot recovery and denial of private results on partial sets.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #679. The T259 and T254 principal comparisons exclude a separately provisioned T88 issuer.

- changes_requested — Fix 1 assigned at 40f93aa. Bind the issuer separately from the standard finalizer, retain provenance and all live checks, and exercise distinct disposable principals with cross-lane denials.

- in_review — PR #679 at 1460299. Hosted run 53244302056 passed. Independent review assigned. Round 2 covers the separate issuer login and executor, T254 and T259 provenance, workload proof and denial of crossed operations.

- in_review — APPROVE. Round 2 on PR #679. Round 2 approved. Migration 05820 separates issuer and finalizer, records one private result per approved slot and requires a committed assembly audit. Fixtures simulate CMS and supervisor observations.

- done — PR #679 squash-merged at 59c95d1. Round 2 approved. Migration 05820 separates issuer and finalizer, records one private result per approved slot and requires a committed assembly audit. Fixtures simulate CMS and supervisor observations.
