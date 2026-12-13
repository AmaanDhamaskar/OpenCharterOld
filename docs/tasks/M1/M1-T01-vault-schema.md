# M1-T01 Vault metadata, versions and wrapped company key storage

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T01-vault-schema |
| Base | milestone/M1 |
| Depends on | none |
| Requirements | REC-3, REC-4, ROLE-3, ROLE-4, ADM-2 |
| Security-sensitive | yes |

## Goal

Create the tenant-bound storage foundation for documents, immutable versions and wrapped company keys.

## Scope

Only the next migration, matching SQL tests, and docs/vault-storage.md. Do not implement HTTP routes, cryptography, ingestion or job processing.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Add company_keys, documents and document_versions with id, company_id, timestamps and actor fields. Use tenant-qualified foreign keys, stable version ordering, exact nonnegative sizes, content digest and validated folder, scope and privilege. Use a bounded JSONB encrypted payload envelope per version from T02, with no direct user grants on ciphertext. Store the M0 wrapped key as JSONB. Document columns and permissions.
- [ ] Protect every table with four RLS policies and explicit grants. Test each role and operation, unauthenticated, wrong-company, privilege and invalid scope cases. Metadata reads require the document scope and privileged role when applicable. Worker-only key and ciphertext operations, immutable versions, no direct end-user mutations.
- [ ] Prepare reusable company-scoped document access helpers consistent with the M0 membership model. Leave atomic write and audit RPCs to T05 and T06. No plaintext file data or real keys in fixtures.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Ready for assignment.

- in_progress — Executor assigned the only active migration for tenant and version storage. Publish schema contracts for later tasks.

- in_review — PR #25 at fb893c0. Fresh reviewer assigned. Disposable startup stalled. The executor ran all SQL suites with the new migration in one local rollback-only transaction and verified that no vault tables remained. CI must exercise the full migration chain.

- in_review — APPROVE. Hosted run 49041841654 passed. The reviewer passed 254 unit tests and five SQL suites, and verified rollback. Hosted CI checked the migrations from an empty database.

- done — PR #25 squash-merged. All three tables passed independent RLS review and the full hosted migration sequence.
