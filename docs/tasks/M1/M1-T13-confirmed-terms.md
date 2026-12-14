# M1-T13 Verified term decisions and immutable provenance

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T13-confirmed-terms |
| Base | milestone/M1 |
| Depends on | T11, T38 |
| Requirements | REC-5, REC-6, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Require an explicit user decision to record a proposed document value.

## Scope

Next SQL migration and tests, confirmation contract docs. No UI or provider code.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Enforce scoped authority, explicit actor, original version, proposal identity, source locator, review status and concurrency. Preserve exact source, suggested value and approved or corrected value with encrypted sensitive material. Reject stale, replayed and cross-company decisions. No model write, automatic promotion or ledger updates.
- [ ] Keep the change and event atomic. Protect history and citations from less privileged roles. Cover all RLS operations and role cases, denial, audit and idempotency.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T11.

- todo — Reference immutable extraction results from T38. T39 supplies review and search read access.

- todo — Bind each decision to its exact zero-based proposal index and verified reviewer. See [decision 0011](../../decisions/0011-term-decisions.md).

- in_progress — Executor assigned the next migration after T38 for explicit human decisions. Bind the immutable T38 proposal index and T43 context under decision 0011. T39 owns the read path.

- in_progress — Limit individual encrypted decision payloads to 16 KiB for the T39 review read. Include exact-boundary tests. See decision 0011.

- in_review — PR #52 at 5a27290. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49082618327 passed. Independent rollback of 11 migrations and 13 SQL suites passed. Both decision races and stale-version checks passed at two isolation levels.

- done — PR #52 squash-merged. T39 owns authorized historical reads. T14 verifies and seals each proposal with its decision and original citation.
