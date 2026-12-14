# M2-T55 Wait for the company record before testing the leadership link

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T55-profile-navigation-test |
| Base | milestone/M2 |
| Depends on | none |
| Requirements | REC-1, REC-2 |
| Security-sensitive | yes |

## Goal

Hosted run 49271649742 on M2-T05 timed out waiting for Leadership history in the compact profile test. Both the directory and company record offer the same link. The current test can press the link on the departing directory before Next finishes returning to the record.

## Scope

Only apps/web/e2e/company-profile-cases.ts. No product changes, timeout or retry increases, global test options or authentication fixture changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Keep the real keyboard flow via the directory, the company record and then appointments. Wait for the company record destination and its unique ready content before activating its Leadership history link. Confirm the destination and loaded heading. Keep existing assertions and setup. No sleeps or forced navigation between these links.
- [ ] Run the affected compact test at least three times and the standard isolated authenticated suite. Preserve the existing synthetic-only setup and protected browser logging rules. If an application issue is reproducible with correct sequencing, report the evidence and park the test change without hiding that failure.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Ready for assignment.

- in_progress — Executor assigned the shared leadership link race. Verify the directory to record to leadership transitions independently and keep all assertions.

- in_review — PR #121 at df8eb9b. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49284272300 passed. Executor and reviewer each passed three focused tests and 62 authenticated tests with extraction enabled.

- done — PR #121 squash-merged. All keyboard assertions preserved. The test waits for the company record and loaded appointments page.
