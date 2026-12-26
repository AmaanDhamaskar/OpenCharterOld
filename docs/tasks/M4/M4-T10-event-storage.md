# M4-T10 Store and verify an append-only signing journal

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | todo |
| Branch | task/M4-T10-event-storage |
| Base | milestone/M4 |
| Depends on | T06, T09, T22 |
| Requirements | SIG-7, SIG-9, REC-6, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Reproduce the canonical event bytes in Postgres and append immutable events against a serialized envelope head.

## Scope

One new migration in supabase/migrations, rollback-only supabase/tests and docs/signing-journal.md. Use T06 vectors and T04 storage. Private implementation only. Public access, operation-specific issuance and concurrency harness are separate tasks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Record trusted UTC time, exact tenant, envelope, ordered sequence, event type, actor reference, commitments and previous event digest. Use a safe search path and explicit grants. Restrict appends to authorized private callers. Serialize writers and reject update, delete, duplicate sequence, invalid origins and cross-tenant input. Keep private details encrypted.
- [ ] Reproduce canonical bytes and SHA-256 for T06 fixtures in SQL, including non-default session settings. Test continuity, ordering, tamper detection on a detached copy, denial of trigger bypass and tenant isolation. Preserve the real immutable journal throughout.
- [ ] RLS for every table and all four operations, all roles with positive and negative tests. No browser, Agent or direct service table access. Document anchoring, atomicity and query scope.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Third migration after the canonical vectors.

- todo — Also depends on M4-T22. Serialize the journal migration after field constraints.
