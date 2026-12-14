# M1-T69 Manage officer and director appointments from the directory

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T69-appointments-ui |
| Base | milestone/M1 |
| Depends on | T03, T32, T37, T41, T46, T55 |
| Requirements | REC-1, REC-2, REC-6, ROLE-3 |
| Security-sensitive | yes |

## Goal

Give authorized Record users a dedicated leadership history view linked from the existing directory. Split this view from the company profile as T46 supplies the operations and T55 supplies exact version links.

## Scope

Only a new /record/appointments route, a link in the directory, related tests, docs and independent browser cases imported by the existing directory.spec.ts. Use existing T46 helpers, T32 directory and shared UI. Do not change shell files, auth fixtures, Playwright configs, package exports, database or vault UI.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] List all dated officer and director appointments with person and role, current and prior terms, date boundaries, scheduled entries, paging and exact links to the directory. Provide accessible creation, editing and ending of terms. Make every eligible person selectable, including on later pages. Support optional authorized Record evidence for a change using an exact version. Use descriptive choices without requiring UUID entry. Keep evidence on the immutable event.
- [ ] Use T46 with render-bound company, record and displayed microsecond revision and fresh authorization. Validate untrusted form fields, check authority for every reference, prevent stale or cross-company changes and avoid leaking names and document titles in URLs or logs. Handle empty, stale, invalid, denied, loading and error states. No legal advice or equity math.
- [ ] Cover authorized changes and historical reads, direct denials and stale submissions. Include keyboard and mobile browser checks in the disposable production Auth suite with fictional people and synthetic metadata. Use no worker credentials or new launcher options. T19 will link the company profile and T23 will verify integration with real uploaded evidence.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — T16 upload controls are unnecessary for the independent directory view. Use the approved T55 version navigation and the existing isolated Auth fixtures.

- in_progress — Executor assigned leadership history under Record with a directory entry point. Reuse T46 and T55, keep the UI shell untouched and verify with disposable production Auth.

- in_review — PR #83 at 27f3a88. Fresh independent review assigned.

- in_review — PR #83 at e5bd116. Integrated the approved T47 production-only Auth runner, T67 trace controls and T68 redirect checks before the independent review. The twelve-file task diff is unchanged.

- changes_requested — Round 1 found that two same-title evidence sources may have identical labels. Verify a deliberate selection persists the exact version.

- changes_requested — First fix assigned for distinct evidence choices, selected version labels and a browser regression. T19 and T21 should use the same distinction for evidence.

- in_review — PR #83 at d97d901. Fresh second review assigned for same-title evidence choices and the exact version recorded on each event.

- in_review — APPROVE. Hosted run 49190110554 passed. Independent checks passed with 2,088 unit and 53 browser tests. Same-title source selection retains the exact evidence on the original appointment event.

- done — PR #83 squash-merged. Round 2 approved. Dated leadership terms link directory entries and immutable evidence.
