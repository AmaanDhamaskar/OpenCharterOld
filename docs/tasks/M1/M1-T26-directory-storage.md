# M1-T26 People and organizations in the shared directory

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T26-directory-storage |
| Base | milestone/M1 |
| Depends on | T03 |
| Requirements | REC-2, REC-6, ROLE-3 |
| Security-sensitive | yes |

## Goal

Implement the directory portion of T10 independently of document processing. Keep the profile and role appointments in T10. Follow the M1 integration decisions and the T03 directory and event schemas.

## Scope

Only the next migration after vault storage, matching SQL tests and docs/company-record.md. Do not edit applied migrations or other tasks. Avoid shared migration dependencies outside this task. No directory UI, profile, appointment or equity changes.

## Acceptance criteria

- [ ] Tenant-qualified people and organizations have UUIDs, creation and update timestamps and actor, with normalized nonempty names and duplicate protection within tenant and kind. Use the approved domain schemas. Define how to handle duplicate names. No real data, contact fields or equity.
- [ ] Support scoped reads, create and update from verified Record workspace callers. Check membership when committing. Prevent lost updates, forged actor or tenant, direct writes and cross-tenant references. Protect all tables with RLS policies for all four operations and explicit grants. Include all roles, nonmembers, missing subject, revocation and cross-tenant tests.
- [ ] Atomically append actor, timestamp, source (null on manual edits) and before/after domain state to events. Verify ordering, immutable history, rollback on failure and T03 payload compatibility. Document typed query and edit contracts for T10, T19 and T22.
- [ ] Frozen install, lint, typecheck, unit tests and isolated SQL suite pass. Follow SECURITY.md section 5. Keep the diff around 600 lines or less. No live models, secrets or real records.

## Log

- todo — Split from T10 for an independent migration and role review. T03 merged.

- in_progress — Executor assigned the only active migration. Use T03 directory schemas and T01’s successor migration number.

- in_review — PR #26 at 1eccb82. Fresh reviewer assigned. The directory migration and all six suites passed the local rollback-only check.

- changes_requested — First fix executor assigned. Restrict directory names to the shared Unicode repertoire and remove direct service-role reads and writes on events. May update the superseded tenancy fixture grants and docs. Keep all denials and membership checks.

- in_review — PR #26 at f07b744. Fresh reviewer assigned to verify shared Unicode support and removal of direct service-role event grants.

- in_review — APPROVE. Hosted run 49046753310 passed. The reviewer passed 332 unit tests, six SQL suites and the cross-check of SQL rows and events against T03.

- done — PR #26 squash-merged. Round 2 verified Unicode 15.1 and RLS protections. Service-role direct reads and inserts on events are revoked.
