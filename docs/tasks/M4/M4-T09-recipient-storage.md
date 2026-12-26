# M4-T09 Constrain recipients, documents and field assignments

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | todo |
| Branch | task/M4-T09-recipient-storage |
| Base | milestone/M4 |
| Depends on | T04, T07, T14, T15 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-5, SIG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Give signing operations tenant-bound child records that cannot reference a document, signer or envelope revision from another plan.

## Scope

One new migration in supabase/migrations plus rollback-only supabase/tests and docs/signing-resources.md. Build on T04, T02, T07 and T14. Distinguish exact document grants from field assignments. A recipient needs the relevant document grant for each field. The sealed signing profile requires identical full document scope. Preserve narrower access in standard mode. No public entrypoints, storage bucket changes, claims, event journal, guest authentication or service RPCs.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Constrain tenant, envelope and revision together. Bind fields to one document and recipient inside that exact envelope. Enforce unique slots and valid geometry and kinds. Describe how the later atomic draft operation enforces whole-plan requirements. No plaintext private identity, filenames, filled values, passphrases or raw capability material.
- [ ] Keep every resource private, outside Vault indexing and all Agent source and extraction paths. Use company keys on all tables, RLS for every operation and explicit grants. Test each role and operation, privileged fixtures, mismatched references, forbidden direct writes and cross-tenant reads with positive controls.
- [ ] Include a multi-document, two-director fixture, negative geometry, mode and routing examples, and a viewer-only secure send. State which constraints require business operation tests later.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Second migration after the header and draft plan.

- todo — Also wait for T07 and T14. Match payload contexts and keep document grants distinct from field assignments.

- todo — Also depends on M4-T15. Use the protected delivery metadata format for contacts in either mode.
