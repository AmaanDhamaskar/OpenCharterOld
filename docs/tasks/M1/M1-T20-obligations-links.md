# M1-T20 Obligation tracking and tenant-safe record links

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T20-obligations-links |
| Base | milestone/M1 |
| Depends on | T10, T13, T39 |
| Requirements | REC-6, REC-7, REC-10, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Persist deadlines, recurring duties, owners and evidence with authorized record links.

## Scope

Next migration and its SQL tests, contract docs. Do not add ledger, approval or envelope tables early.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Validate deadlines, recurring schedule, owner and status, source rule and closing evidence. Enforce tenant-qualified links to actual M1 objects and authorize both resources on every read and change. Keep privileged evidence private, including event history. Provide extension points for future authoritative transaction, approval and signing records.
- [ ] Record append-only events with actor, time and before/after. Cover every role and operation, privilege and cross-company isolation, dangling/forged links, invalid dates and ownership, repeated completion and evidence rules.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T10, T13.

- todo — T39 precedes this migration.

- todo — Follow [decision 0012](../../decisions/0012-manual-obligations.md) for manual tracking, owner authority and evidence scope.

- in_progress — Executor assigned the next migration after T39. Apply decision 0012 to owner eligibility, Compliance evidence and history. T21 owns user-facing operations.

- in_review — PR #58 at bee6531. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49092155097 passed. Both local runs passed 787 unit tests and all 15 SQL suites in rollback. Scope revocation and forged evidence were denied.

- done — PR #58 squash-merged. T54 implements authenticated server operations for T21. T22 uses the audited evidence and event contract.
