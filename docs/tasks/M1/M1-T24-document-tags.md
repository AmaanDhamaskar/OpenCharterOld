# M1-T24 Scoped document tags and metadata editing

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T24-document-tags |
| Base | milestone/M1 |
| Depends on | T06 |
| Requirements | REC-3, REC-4, REC-6, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Support scoped catalog organization without leaking private labels.

## Scope

Next SQL migration after T06, related tests and docs/vault-storage.md. Do not change ingest or read signatures without coordination.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Persist bounded tags on authorized documents with tenant-qualified references, normalization and uniqueness. Add RLS policies and operation tests for every role. A shared tag must never reveal a restricted document or unused private label.
- [ ] Expose scoped, authorized, concurrency-safe editing for title, folder and tags with append-only before/after events. Keep privilege immutable and prevent indirect scope changes. Include wrong-company, revoked, malformed, duplicate and stale cases.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T06.

- in_progress — Executor assigned the sole migration after T06. Add scoped tags and version-checked metadata edits with an immutable event history.

- in_review — PR #36 at f2d421d. Fresh review of the migration, role tests and multi-session races assigned. T35 owns metadata handler validation and RPC extension before T09 registration.

- in_review — APPROVE. Hosted run 49055089518 passed. All eight SQL suites and real two-session race checks passed, including concurrent revocation and stale snapshots.

- done — PR #36 squash-merged. Tags follow document visibility. Metadata edits compare both head and revision before writing an event.
