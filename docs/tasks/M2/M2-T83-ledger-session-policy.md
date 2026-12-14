# M2-T83 Require a non-anonymous Auth session for direct Equity reads

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T83-ledger-session-policy |
| Base | milestone/M2 |
| Depends on | T06, T24, T53, T81 |
| Requirements | EQ-1, EQ-4, ROLE-3 |
| Security-sensitive | yes |

## Goal

Close the direct ledger read gap identified during T68 review. A Supabase anonymous user can have the authenticated database role. A matching membership alone must never grant that session the OCF projection.

## Scope

One new migration after T81, targeted Supabase RLS tests and docs/equity-access.md. No edit to applied migrations. Keep general workspace policies and unrelated tables unchanged.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Require a signed-in non-anonymous Auth subject in addition to all existing company and scope checks on direct OCF reads. Align the read policy with the T24 and T53 session boundary. Preserve ordinary non-anonymous and compatible legacy reads, exact column restrictions and denial of writes. Document supported claims and the requirement to keep anonymous sign-ins disabled.
- [ ] Exercise a matching subject and membership for every role with anonymous and ordinary claims, malformed anonymous claims, absent and revoked grants, foreign company, direct queries with and without a filter, and SQL anon and service_role denials. Verify existing policy suites and ordinary T25 reads.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T06, T24, T53, T81.

- in_progress — Executor assigned migration 02700 for direct ledger policy checks on non-anonymous sessions. Preserve legacy ordinary reads and deny malformed claims.

- in_review — PR #152 at 3b17d84. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49352810282 passed. 81 T25 checks, 22 SQL suites across ten new migrations, confirmed rollback and holder mapping race checks.

- done — PR #152 squash-merged. Direct RLS denies anonymous and malformed session flags. T88 aligns authenticated RPCs.
