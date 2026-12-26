# M4-T33 Verify signing journal serialization and rollback

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T33-journal-concurrency |
| Base | milestone/M4 |
| Depends on | T10 |
| Requirements | SIG-7, SIG-9, REC-6, ROLE-3 |
| Security-sensitive | yes |

## Goal

Show that simultaneous appends cannot fork an envelope journal or advance its head without the event.

## Scope

Use scripts/db/ and the verified isolated PostgreSQL race harness in .github/workflows/verify.yml plus docs/signing-journal.md. Follow the existing pinned image, no-network, read-only workflow conventions. No new migration, durable data, product endpoint, real credentials or model calls.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] In a disposable isolated database with synthetic records, coordinate real independent transactions with deterministic lock observation and bounded timeouts. Cover concurrent appends and rollback while a second caller waits. Verify every sequence, predecessor, digest and exact resulting head and count. Exercise another tenant with coincident envelope identifiers and ensure independence.
- [ ] No reset, drop, truncate, global role changes, networked project access or changes to existing tests and gates. Keep diagnostics fixed and teardown confined to the job-owned ephemeral environment. Test failure and cleanup paths.
- [ ] Run the additional test in hosted verification and confirm that all existing checks remain intact. Report timing and remaining scope for effect-specific replay and recovery.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Run after journal storage. Serialize workflow edits with certificate tasks.

- in_progress — Verify serialized appends, rollback and tenant independence with the pinned race harness. Keep migration and certificate checks intact.

- in_review — PR #428 at 40b7dad. Hosted run 52020161495 passed. Independent review assigned. Verify lock observation, exact receipts, tenant independence and cleanup. Authenticator is a local fixture inside the disposable database.

- in_review — APPROVE. Hosted run 52020161495 passed. Round 1 approved. Concurrent journal commits, rollback, tenant independence and forced cleanup passed in the isolated database.

- done — PR #428 squash-merged at 73b991f. Round 1 approved. Concurrent journal commits, rollback, tenant independence and forced cleanup passed in the isolated database.
