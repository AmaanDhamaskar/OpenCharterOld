# M1-T19 Company profile, directory and leadership history

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T19-record-ui |
| Base | milestone/M1 |
| Depends on | T03, T10, T32, T36, T37, T46, T55, T69 |
| Requirements | REC-1, REC-2, REC-6, ROLE-3 |
| Security-sensitive | yes |

## Goal

Deliver a real scoped company record and shared directory.

## Scope

apps/web company record routes and server-side APIs, related tests. Use T03 core domain boundaries. Split UI subsections if needed.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Enable view and edit of company facts, people, organizations, registered agent and role history. Link to authorized charter and bylaws versions, display authoritative equity references only, and provide a precise pending state until M2. Do not invent classes or share totals.
- [ ] Check permission and input boundaries, validation, tenant isolation and stale edits. Test complete keyboard and mobile flows against fictional company fixtures.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T03, T10, T16.

- todo — T32 delivers directory listing and editing first. Reuse its link, integration and identities in the profile and leadership views.

- todo — Use the T37 appointment APIs and the corrected T36 input limits.

- todo — Use T46 for profile and appointment reads and saves. T19 owns the accessible forms, exact vault and directory links and browser tests.

- todo — T69 supplies the dated appointment editor, list and browser tests. Link it from the profile. Use T55 for exact charter and bylaws navigation. Its version links are sufficient without T16’s upload controls. T23 still verifies the combined workflow.

- in_progress — Executor assigned the company profile and existing directory and appointment links. Use T46 and exact T55 paths. Reuse T69’s distinction between same-title documents, preserve stale-edit checks and defer stock-class facts to OCF in M2.

- in_review — PR #87 at f1d6577. Fresh independent review assigned.

- changes_requested — Round 1 found a native GET fallback for profile data, a false confirmation on evidence-only submissions and ambiguous saved link labels.

- changes_requested — First fix assigned for a safe native form method, preserving evidence when no profile changes were saved and disambiguating saved references after reload.

- in_review — PR #87 at 2bf28c1. Fresh second review assigned for native POST fallback, retained evidence on unchanged facts and disambiguated saved labels.

- in_review — APPROVE. Hosted run 49204918342 passed. Round 2 independent verification passed 2,153 unit and 58 browser tests including evidence-only submission and native POST fallback.

- done — PR #87 squash-merged. The profile links current directory, leadership and exact charter and bylaws versions. Authorized shares await M2 OCF records.
