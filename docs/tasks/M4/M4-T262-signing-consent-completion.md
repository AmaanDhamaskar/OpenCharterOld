# M4-T262 Publish one complete standard set and close only its bound Governance consent

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | in_review |
| Branch | task/M4-T262-signing-consent-completion |
| Base | milestone/M4 |
| Depends on | T10, T52, T55, T56, T65, T66, T87, T88, T113, T117, T231, T246, T249, T253, T254, T259, T260, T261 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Commit the whole protected standard publication, completion certificate and exact written consent closure once. Preserve history through later access.

## Scope

One additive private invoker migration 20261201005830 in supabase/migrations/, isolated tests under supabase/tests/, scripts/db/ and related packages/signing/src/ fixture support, docs/signing-consent-storage.md and docs/signing-standard-completion.md. Only standard unlinked or exact director consent scope. No public grants, production activation, ledger changes or other approval types.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Preserve T259 and T260 scope lock order. Revalidate the live finalization, supervisor permit, exact issuance set, independently checked T261 outputs, T231 journal, source, grants and administrator decision. Recheck both exact named T55 directors, current appointments and protected contacts, T56 bindings, verification, consent and signature receipts against the current pending T52 revision and T66 commitment. Follow T87, T88 and T113.
- [ ] Under a single confirmed transaction append the T10 completed event, bind its exact checkpoint to the protected T246 certificate, record immutable ordered PDF and certificate versions, finalization and completion evidence and close only the exact linked pending approval. Keep native verification outside authority locks. Refuse competing, partial, ambiguous or mismatched publication. Ensure the authoritative signed status prevents reuse as pending or subsequent replacement or withdrawal of that closed consent. Preserve other approvals and original history.
- [ ] Use T253 and the committed issuance flow. Prove one closure on race and replay. Cover a contact revision change with the same address racing publication in both orders, different current directors, crossed evidence, stale roster or approval, revocation, missing or mismatched output, stale generation, expired or uncertain commit and rollback. Verify no pending action can treat the signed consent as open.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Atomic publication and exact closure are the first exit assertion.

- in_progress — Commit the complete standard set, certificate and journal checkpoint with exact director consent closure. Migration 05830 has exclusive use of the sequence.

- in_review — PR #683 at f65ee3f. Hosted run 53284945250 passed. Independent review assigned. Review atomic consent closure, preservation of history, complete set and same-address contact races.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #683. Recheck the T258 permit at commit dispatch. Authenticate actual T261 outputs and exercise unlinked publication. Two CI reruns failed. Resolve the outer step timeout through T290.

- changes_requested — Fix 1 assigned at 456fe00 after syncing approved T290. Resolve all review findings and keep the signed guest replay fixture authority within the original live bundle. Retain all checks and deadlines. Measure invitation and workspace times.

- in_review — PR #683 at d3f1c48. Hosted run 53309403153 passed. Independent review assigned. Check the live T258 publication permit and T261 output authentication. Linked and unlinked publication passed within the T290 budget.
