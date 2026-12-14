# M1-T37 Dated officer and director appointments

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T37-leadership-history |
| Base | milestone/M1 |
| Depends on | T03, T10, T26 |
| Requirements | REC-1, REC-2, REC-6, ROLE-3 |
| Security-sensitive | yes |

## Goal

Complete the appointments part of T10 independently of profile changes. Preserve the shared directory as the authority for a person's identity.

## Scope

Next migration after T10, corresponding SQL tests and docs/company-record.md. T03 defines the input, stored projection and role_held event payload. No profile migration edits.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Store role history with tenant-qualified references to people and enforce valid dates, inclusive ranges, role kind and canonical title. Preserve multiple separate terms and the source version where supplied. Require nonprivileged Record scope for any linked evidence.
- [ ] Use the verified session and T26 actor lock, current write authority and optimistic edit tokens. Record append-only before and after events transactionally. Cover RLS on all four operations and every role including positive, denial, cross-company, forged actor, stale, invalid dates and historical reconstruction tests. Document RPC and stored fields.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Split from T10 to keep the profile and leadership changes independently reviewable. Wait for T10.

- in_progress — Executor assigned the sole migration after T10. Link appointments to tenant directory people and preserve role history.

- in_review — PR #41 at b4049af. Fresh review assigned for the appointment migration, the role matrix, historical sources and stale edit checks.

- in_review — APPROVE. Hosted run 49060546929 passed. Seven pending migrations and ten SQL suites passed locally with rollback. All 483 enabled unit tests passed.

- done — PR #41 squash-merged. Independent review confirmed tenant-qualified people, inclusive dates, stale checks and replayable evidence.
