# M4-T09 Constrain reviewed recipient assignments

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T09-recipient-storage |
| Base | milestone/M4 |
| Depends on | T04, T07, T14, T15 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-5, SIG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Store the recipient side of the reviewed plan. T21 adds documents and grants and T22 binds fields to those grants.

## Scope

One new migration in supabase/migrations plus rollback-only supabase/tests and docs/signing-resources.md. Use T04 headers and reviews, T02 routing and T15 encrypted delivery contacts. No public entrypoints, storage buckets, journal, guest authentication, service RPCs, documents, grants or fields.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Constrain tenant, envelope and immutable review together. Keep recipient assignment, opaque identity and contact version unambiguous. Enforce signer or viewer role by purpose and unique bounded serial slots or parallel routing. Use the T15 wrapper for both modes with the company key reference and strict format bounds. No plaintext identity, raw capabilities or sealed content.
- [ ] Test two directors, secure send, routing and role conflicts, malformed wrappers and cross-tenant, cross-envelope and cross-revision substitutions. Document which guarantees require later authenticated encryption, authoritative contact and approval checks or whole-plan validation. Keep every resource outside Agent and Vault access.
- [ ] Keep every table private with company_id, tenant-qualified foreign keys, RLS for all operations and explicit ACL revokes including service_role. Test CRUD denials against populated rollback-only synthetic fixtures for browser and worker roles, independent RLS denials with temporary grants for non-bypass roles, constant updates, unconditional deletes and positive owner controls. Verify immutability and trigger configuration without destructive commands.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Second migration after the header and draft plan.

- todo — Also wait for T07 and T14. Match payload contexts and keep document grants distinct from field assignments.

- todo — Also depends on M4-T15. Use the protected delivery metadata format for contacts in either mode.

- todo — Scope T09 to recipient storage. T21 and T22 handle documents, grants and field definitions separately.

- in_progress — Implement the isolated recipient migration with immutable contact bindings and independent ACL and RLS controls. Leave document grants and fields to T21 and T22.

- in_review — PR #413 at c6bd42c. Hosted run 51981894460 passed. Independent review assigned. Verify every role, routing constraints, exact wrapper shape and immutable review binding.

- in_review — APPROVE. Hosted run 51981894460 passed. Round 1 approved. Keep assignments bound to an exact review with explicit routing, opaque identity and protected delivery contact.

- done — PR #413 squash-merged at 6687ef2. Round 1 approved. Keep assignments bound to an exact review with explicit routing, opaque identity and protected delivery contact.
