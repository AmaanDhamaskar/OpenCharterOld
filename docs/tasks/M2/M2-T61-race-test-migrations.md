# M2-T61 Restore the vault and term race suites across Equity migrations

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T61-race-test-migrations |
| Base | milestone/M2 |
| Depends on | T48 |
| Requirements | ROLE-3, ROLE-5, EQ-1, EQ-2 |
| Security-sensitive | yes |

## Goal

Both vault_write_races.sh and term_decision_races.sh failed at setup with SQLSTATE 42883 on the branch including migration 02100. Their private clusters define auth.uid() only. The review migration now also references auth.jwt(). T58 requires a migration transaction for its membership lock.

## Scope

Only scripts/db/vault_write_races.sh and scripts/db/term_decision_races.sh and directly related test support. No migration edits, production changes, assertion removals, remote operations or new dependencies.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Keep the disposable clusters network isolated. Supply the minimum synthetic Auth schema support needed for every current migration. Run each complete migration transactionally and fail closed on errors. Preserve every concurrency check and all cleanup and logging safeguards. Ensure the setup remains compatible with T58's transaction-scoped table lock.
- [ ] Reproduce both failures on the task base, then show both scripts running through the expected race outcomes. Use the existing private Unix-only disposable clusters with local Docker. Repeat on the integrated T58 tree at milestone review.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Both scripts failed during setup on T48 with missing function SQLSTATE 42883. Preserve their coverage of every migration and transaction semantics.

- in_progress — Executor assigned disposable harness setup after reproducing SQLSTATE 42883 in both scripts. Keep the full migration chain, transaction boundaries, existing races and synthetic-only fixture data.

- in_review — PR #125 at 157477b. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49291052656 passed. Local rollback, vault and term race suites passed. Repeat with T58 integrated.

- done — PR #125 squash-merged. Both race suites passed against 21 migrations. Repeat with T58 integrated.
