# M4-T55 Bind the required director pair and sources to one consent revision

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T55-consent-requirements |
| Base | milestone/M4 |
| Depends on | T52, T27 |
| Requirements | GOV-3, SIG-8, REC-1, REC-10 |
| Security-sensitive | yes |

## Goal

Resolve the named directors and the approved source mode and count from the immutable Governance revision, independently of a signing draft.

## Scope

One additive migration in supabase/migrations with rollback-only supabase/tests and docs/signing-consent-requirements.md. Use decision 0044 and docs/signing-roster.md. Limit this task to immutable director requirements and the source set declaration. T65 stores the individual sources and T66 verifies the commitment. No send, action, closure, public access, endpoint or new mailbox storage.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind exactly two distinct person and director appointment IDs with their exact UTC versions and one source mode with the exact source count from one through eight to one company, approval and revision. Enforce identity, uniqueness and exact completeness when reading an eligible requirement set. A partial set or missing binding can never supply a valid roster. Prevent additional inserts or mutation from changing a complete set. Keep the T52 revision commitment authoritative.
- [ ] Use real tenant-qualified company record references and check the authority snapshot when the requirements are established. Preserve historical bindings through later term and contact changes. T65 will check exact Vault or sealed source bindings. No set is eligible before these bindings and the T66 commitment are verified. Keep sensitive details, email, plaintext and content out of the projection. Document how the service checks current requirements and source access and rechecks the content commitment under lock.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit.
- [ ] Test both source modes, count and identity constraints, duplicate or non-director appointments, wrong and stale versions, other tenants, missing or additional rows, historical stability and protected reads. Use synthetic fixtures.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Store the immutable director and source requirements that T27 consumes.

- todo — Record directors, mode and count first. T65 adds source versions and T66 checks the commitment.

- in_progress — Bind both exact director appointments and the source count and mode to T52. Keep T65 individual sources and T66 commitment verification separate.

- in_review — PR #450 at 0997da5. Hosted run 52061866062 passed. Independent review assigned. Check current authority and exact appointment versions, immutable source declarations, and RLS denials.

- in_review — APPROVE. Hosted run 52061866062 passed. Round 1 approved. Two director appointments and source mode and count are immutable on the exact pending revision.

- done — PR #450 squash-merged at 79fb019. Round 1 approved. Two director appointments and source mode and count are immutable on the exact pending revision.
