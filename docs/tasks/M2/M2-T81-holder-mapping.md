# M2-T81 Bind an authenticated member to an approved stakeholder record

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T81-holder-mapping |
| Base | milestone/M2 |
| Depends on | T23, T58 |
| Requirements | EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Let an administrator explicitly assign and revoke a holder mapping without changing workspace or document access. T38 consumes the current mapping.

## Scope

One new Supabase migration after 02500, SQL policy and concurrency tests, scripts/db for a local rollback-only race test if necessary and docs/holder-mapping.md. No projection data, general Equity grant, guest access, worker or UI changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Bind a single existing tenant-local posted STAKEHOLDER row to a verified user with a current membership. Require an explicit current authenticated admin approval with exact actor, recipient grant and stakeholder identity. Record the decision and audit assignment and revocation atomically. Support safe current-authority lookup by an admin and the holder, with no enumeration of unrelated mappings. Use an unambiguous one-to-one mapping within a company. Reject conflicting assignments, stale requests and revocation of replacements. Never reactivate an old mapping after grant edits, removal or rejoining. Do not prevent existing membership changes or revocation.
- [ ] Test all roles and all four database operations, anonymous and unverified users, foreign tenant, stale grants, non-stakeholder targets, repeat and concurrent decisions, permission changes, audit failure and reinstatement. Verify a mapped user still cannot read the ledger or any extra documents. Document exact grant and mapping identity checks required for T38.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T23, T58.

- in_progress — Executor assigned 02600, the only active migration. Bind exact recipient and admin grants to the posted stakeholder row. No extra workspace, ledger or document permissions.

- in_review — PR #148 at fe14a39. Fresh independent review assigned.

- changes_requested — Review 1 found sensitive associations in shared audit rows despite separate checks on assignment lookups.

- changes_requested — Fix 1 assigned in the unmerged 02600 migration. Keep associations only in the restricted decision journal. Use an opaque audit reference and test audit read isolation. Correct the fictional SQL records.

- changes_requested — Fix 1 includes the private journal and audit isolation plus the is_anonymous field on the Auth test doubles in vault_write_races.sh and term_decision_races.sh as needed. Both scripts apply the entire migration sequence. Recheck all three race suites.

- in_review — PR #148 at a246d30. Second independent review assigned for opaque audit entries, verification restrictions, realistic SQL fixtures and all three race suites.

- in_review — APPROVE. Hosted run 49345265334 passed. 22 SQL suites, all nine new migrations and all three affected race suites passed. Verified opaque audit entries and pinned OCF fixtures.

- done — PR #148 squash-merged. Grant-bound holder mapping, admin-only opaque audits and safe revocation for T38.
