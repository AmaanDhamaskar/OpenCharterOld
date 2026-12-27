# M4-T55 Bind the required director pair and sources to one consent revision

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | todo |
| Branch | task/M4-T55-consent-requirements |
| Base | milestone/M4 |
| Depends on | T52, T27 |
| Requirements | GOV-3, SIG-8, REC-1, REC-10 |
| Security-sensitive | yes |

## Goal

Resolve the named directors and the entire set of approved document versions from the immutable Governance revision, independently of a signing draft.

## Scope

One additive migration in supabase/migrations with rollback-only supabase/tests and docs/signing-consent-requirements.md. Use decision 0044 and docs/signing-roster.md. Limit this task to immutable requirements. No send, action, closure, public access, endpoint or new mailbox storage.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind exactly two distinct person and director appointment IDs with their exact UTC versions and a nonempty bounded set of distinct document and source version pairs to one company, approval and revision. Enforce identity, uniqueness and exact completeness when reading an eligible requirement set. A partial set or missing binding can never supply a valid roster. Prevent additional inserts or mutation from changing a complete set. Keep the T52 revision commitment authoritative.
- [ ] Use real tenant-qualified company record references and check the authority snapshot when the requirements are established. Preserve historical bindings through later term and contact changes. Standard Vault versions must belong to the stated document and company. Sealed source identities refer to browser uploads and require separate live eligibility and artifact checks before use. Keep sensitive details, email, plaintext and content out of the projection. Document how the service checks current requirements and source access and rechecks the content commitment under lock.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit.
- [ ] Test both source modes, count and identity constraints, duplicate or non-director appointments, wrong and stale versions, other tenants, missing or additional rows, historical stability and protected reads. Use synthetic fixtures.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Store the immutable director and source requirements that T27 consumes.
