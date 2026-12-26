# M4-T22 Constrain field assignments to granted documents

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T22-field-storage |
| Base | milestone/M4 |
| Depends on | T21 |
| Requirements | SIG-1, SIG-5, SIG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Prevent assigning a field to anyone without the corresponding signing role and exact document grant.

## Scope

One new migration in supabase/migrations, rollback-only supabase/tests and docs/signing-resources.md. Use T02, T14 and T21. Only immutable field definitions. No filled values, service endpoints, delivery or file access.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind each field to one signing recipient and one granted document within the exact company, envelope and immutable review. Reject duplicate slots or identities, wrong mode or role, cross-revision or cross-tenant references, invalid kinds, pages and out-of-bounds geometry.
- [ ] Exercise a two-director multi-document example, missing grant, viewer-only secure send and all five kinds. Document any remaining whole-plan validations for the atomic draft operation, including layout conflicts, final limits and required signatures.
- [ ] Keep every table private with company_id, tenant-qualified foreign keys, RLS for all operations and explicit ACL revokes including service_role. Test CRUD denials against populated rollback-only synthetic fixtures for browser and worker roles, independent RLS denials with temporary grants for non-bypass roles, constant updates, unconditional deletes and positive owner controls. Verify immutability and trigger configuration without destructive commands.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Field constraints follow exact recipient grants.

- in_progress — Enforce signer role, document grant and valid page geometry on the exact review. Isolate SQL fixtures from later suites using the T21 rollback pattern.

- in_review — PR #418 at 475a7f0. Hosted run 51995557579 passed. Independent review assigned. Verify exact role, grant and source bindings, geometry, immutable slots and all role denials.

- in_review — APPROVE. Hosted run 51995557579 passed. Round 1 approved. Require the exact signer grant and reviewed page geometry. Recheck overlap, required marks and lower PDF limits before approval.

- done — PR #418 squash-merged at 3b60504. Round 1 approved. Require the exact signer grant and reviewed page geometry. Recheck overlap, required marks and lower PDF limits before approval.
