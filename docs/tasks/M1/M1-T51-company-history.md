# M1-T51 Point-in-time company and directory history

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T51-company-history |
| Base | milestone/M1 |
| Depends on | T03, T10, T26, T36, T37, T44 |
| Requirements | REC-1, REC-2, REC-6, ROLE-3 |
| Security-sensitive | yes |

## Goal

Provide T22 with deterministic replay of the four existing company record event types under [the documented history contract](../../company-record.md).

## Scope

Pure TypeScript in packages/core, tests and the company history API documentation. Only additive exports. No new packages, database changes, UI, auth, authority decisions or vault event replay.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Accept a caller-specified company, an explicit UTC cutoff and already authorized event projections from the company record scope. Parse the exact event kinds and payloads for profiles, people, organizations and appointments with the existing schemas. Fail closed on mixed tenants, inconsistent scope or privilege, invalid event or profile identity, duplicate events and inconsistent history such as a missing create or mismatched before state. Handle missing data explicitly and avoid leaking input in errors.
- [ ] Return the ordered timeline and historical states as of the inclusive cutoff. Keep actor, microsecond time, before and after values, stable IDs and exact source references. Use deterministic timestamp and event ID ordering and do not mutate input. Separate the record observation time from the inclusive civil dates of an appointment. Avoid host timezone assumptions and millisecond rounding.
- [ ] Test all four types, unordered and tied events, repeated edits, microsecond cutoffs, leap days and appointment end dates, empty and incomplete histories and adverse cases. Document the expected database projection and authorization responsibilities for T22. Stay within a single reviewable change.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T03, T10, T26, T36, T37, T44.

- in_progress — Executor assigned company event reconstruction and tests. T22 retains current authorization checks, data loading and history presentation.

- in_review — PR #54 at d7dac4b. Fresh independent review assigned.

- changes_requested — Round 1. First fix assigned to reject updates suppressed by the SQL writers while preserving appointment evidence and clarifying UUID comparisons. Hosted run 49086695032 passed.

- in_review — PR #54 at 6a70b43. Fresh second review assigned for the full company replay diff. The executor passed 793 tests on retry after an initial worker vault timeout and assertion failure.

- in_review — APPROVE. Hosted run 49093119531 passed. The independent suite passed 793 tests and verified all four writers, inclusive dates and UTC day boundaries.

- done — PR #54 squash-merged. T52 follows the replay conventions for document metadata. T22 loads scoped events and rechecks permissions.
