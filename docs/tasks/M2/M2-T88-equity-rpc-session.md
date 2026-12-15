# M2-T88 Require strict session claims across authenticated Equity RPCs

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T88-equity-rpc-session |
| Base | milestone/M2 |
| Depends on | T22, T24, T53, T81, T83 |
| Requirements | EQ-1, EQ-4, EQ-10, REC-9, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Close the T83 follow-up for authenticated Equity functions. Older read and decision functions reject a true anonymous flag but permit malformed claim types.

## Scope

One new migration after T83, focused SQL tests and docs/equity-access.md. May extend affected isolated race checks to exercise the new definitions. Do not change migration history, existing function signatures, memberships or unrelated policies.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Reuse T83 session requirements for the shared Equity review actor and the separate decision path. Preserve grants, security modes, search paths, decision locks, history, tenant filters, verified user checks and RPC results. Deny authenticated anonymous users and present malformed flags, including JSON null. Keep ordinary and supported legacy sessions working. Avoid a callable bypass through any previous entry point.
- [ ] Exercise typed and malformed claims with otherwise eligible users for pending and exact reads, decision and recovery, transaction evidence, export authorization, holder mappings and protected holder audit entries. Verify denials leave no new history or audit. Check decision, posting and holder race coverage on the latest functions.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T22, T24, T53, T81, T83.

- in_progress — Executor assigned migration 02800 to align the review actor and decision RPC with T83. Preserve decisions and lock order. Confirm latest definitions under isolated race tests.

- in_review — PR #157 at bdcbdc7. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49360845495 passed. Rollback-only database suite, decision, posting and holder mapping races passed on the new functions. Denials leave no history or audit entries.

- done — PR #157 squash-merged. All authenticated Equity RPCs and protected holder audits now use T83 strict session checks.
