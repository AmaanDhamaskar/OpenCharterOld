# M4-T65 Pin each approved consent source to an exact version

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | todo |
| Branch | task/M4-T65-consent-source-versions |
| Base | milestone/M4 |
| Depends on | T55, T29, T20 |
| Requirements | GOV-3, SIG-5, SIG-8, REC-1, REC-10 |
| Security-sensitive | yes |

## Goal

Bind a complete set of one to eight approved sources to the exact T55 requirements and T52 pending approval, before the signing review can refer to them.

## Scope

One additive migration in supabase/migrations, rollback-only supabase/tests, docs/signing-consent-requirements.md and docs/signing-consent-storage.md. Cover only the immutable sources and completeness test. No review links, new public grants, endpoints, upload, send, closure, or document bytes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Match the declared count and mode. Require distinct document identities, exact document version bindings and a complete set before use. Reject additional rows, mutation and reused or conflicting bindings. Preserve historical rows. Recheck that the exact pending revision is current when adding requirements. Document atomic creation with T52 and T55 and how the service checks T66 before relying on the set.
- [ ] Standard Vault versions must belong to the stated document and company. Sealed sources need separate private browser upload identities with an immutable binding to the approved content, without exposing the original or a guessable plaintext digest. State the exact subsequent source eligibility, artifact version, contact and grant checks. Do not allow a Vault reference to substitute for sealed content or vice versa.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit.
- [ ] Test real tenant references, wrong or replaced versions, mismatched ownership, partial sets, duplicates, extra sources, wrong mode, historical stability and protected reads in both modes.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Complete T55 with exact document bindings and independently tested completeness.
