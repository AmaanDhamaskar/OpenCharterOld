# M1-T22 Point-in-time record reconstruction and event timeline

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T22-record-history |
| Base | milestone/M1 |
| Depends on | T13, T19, T21, T51, T52, T57, T58, T72, T17, T74 |
| Requirements | REC-6, REC-10, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Make historical record changes traceable to actor and source and allow reconstruction at a selected date.

## Scope

Record history domain helpers in packages/core, authorized event reads, timeline UI and tests. Coordinate any new migration separately.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Provide deterministic, timezone-explicit reconstructions for M1 record types and immutable version references. Show actor, time, before and after and a source link when accessible. Restrict historical reads using current authorization. No ledger arithmetic or plaintext vault contents in history.
- [ ] Test multiple edits, same-time ordering, date boundaries, correction, deletion where supported, missing history, inaccessible sources and privilege exclusion. Include browser coverage for navigating history and citations.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T13, T19, T21.

- todo — Use T51 for the company record and T52 for document history. Filter by current permissions in the database, enforce complete bounded histories and reauthorize all source links.

- todo — Follow [decision 0012](../../decisions/0012-manual-obligations.md) for manual tracking, owner authority and evidence scope.

- todo — T57 adds manual obligation replay. Use T58 for complete server-side workspace history. T22 owns display, navigation and checks on exact source links.

- todo — Use T72 for authorized exact source links after explicit event selection. Keep timeline rendering free of speculative content reads.

- todo — Use T74 for point-in-time display and change details. Resolve only selected sources with T72, then use T17 exact page and decision navigation with prefetch disabled. Cover authorization and browser behavior in T22.

- in_progress — Executor assigned the timeline for each authorized workspace, with links from Record and workspace content including Compliance. Use T58, T74, T72 and T17. Leave the toolbar, vault catalog and search to T18. Update docs/workspace-history.md.

- in_review — PR #95 at 1bb75c0. Fresh independent review assigned.

- changes_requested — Round 1 found a missing authorization recheck after source resolution and case-sensitive comparisons of normalized version IDs. Hosted run 49238164727 passed.

- changes_requested — First fix assigned. Recheck the same actor, company, scope, privilege and membership revision before returning any selected details. Include the authorized web history reader and source helper where necessary. Test revocation while awaiting links and mixed-case UUIDs.

- in_review — PR #95 at 8821b5c. Fresh second review assigned to check the authority recheck after link resolution, mixed-case UUIDs and the complete timeline.

- changes_requested — Round 2 verified the authorization and UUID fixes. Two events with identical changes did not identify which record was affected.

- changes_requested — Second fix assigned. Show the historical record identity on each row and in its selected details. Cover distinct appointments with identical changes and preserve the existing permission and source checks.

- in_review — PR #95 at 11e1b0a. Fresh third review assigned for the complete timeline, including distinct appointments with identical changes.

- in_review — APPROVE. Hosted run 49246650014 passed. The independent reviewer passed 2,337 unit tests and 88 browser checks. I read all changes through 840ffad, including both authorization and record identity regressions.

- done — PR #95 squash-merged. Timeline verified with current permissions, UTC boundaries, affected record IDs and exact cited versions. Both earlier review rounds are resolved.
