# M4-T21 Bind reviewed documents to exact recipient grants

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T21-document-storage |
| Base | milestone/M4 |
| Depends on | T09, T16 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Store immutable document references and reviewed access scopes for a single envelope review.

## Scope

One new migration in supabase/migrations, rollback-only supabase/tests and docs/signing-resources.md. Match T04, T09 and T16. Store opaque identifiers and bounded metadata only. No bucket, object path, plaintext filenames, public operations, filled fields, service grants or Vault indexing.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use exact review, tenant and envelope keys throughout. Bind each explicit grant to one document and one recipient in that same review. Prevent duplicate documents, order slots and grants. Constrain page counts and access flags to accepted plan and mode semantics.
- [ ] Exercise narrower standard grants, multi-document sealed restrictions, secure send and mismatched tenant, envelope, revision and recipient. State which whole-set validations belong to the later atomic draft operation including full sealed visibility and live source checks.
- [ ] Keep every table private with company_id, tenant-qualified foreign keys, RLS for all operations and explicit ACL revokes including service_role. Test CRUD denials against populated rollback-only synthetic fixtures for browser and worker roles, independent RLS denials with temporary grants for non-bypass roles, constant updates, unconditional deletes and positive owner controls. Verify immutability and trigger configuration without destructive commands.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Document and grant migration follows recipient storage.

- in_progress — Add document and grant records for the immutable review, including full sealed download rights and standard preview-only access. Verify independent RLS denials.

- in_review — PR #416 at 18ef751. Hosted run 51989318587 passed. Independent review assigned. Check grant keys and modes, independent role denials, immutable history and fixture isolation.

- in_review — APPROVE. Hosted run 51989318587 passed. Round 1 approved. Immutable document and grant records match the exact source version, assignment and review. Enforce whole-set coverage in the later draft transaction.

- done — PR #416 squash-merged at befb036. Round 1 approved. Immutable document and grant records match the exact source version, assignment and review. Enforce whole-set coverage in the later draft transaction.
