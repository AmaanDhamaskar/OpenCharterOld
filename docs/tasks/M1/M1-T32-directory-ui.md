# M1-T32 People and organization directory in the Record workspace

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T32-directory-ui |
| Base | milestone/M1 |
| Depends on | T03, T26 |
| Requirements | REC-2, REC-6, ROLE-3 |
| Security-sensitive | yes |

## Goal

Give authorized Record users a working directory before T19 adds the profile and role history. Use [the company record contracts](../../company-record.md).

## Scope

apps/web/app/(workspace)/record/directory, a link from [workspace]/workspace-content.tsx, related server helpers, tests and browser scenarios in apps/web/e2e. Extend Playwright test discovery only as needed. No changes to database, permissions, packages, navigation shell, fixtures containing secrets or workspace assignments. Use the existing shared UI.

## Acceptance criteria

- [ ] Users with Record access can open the directory from /record and list, add and rename people and organizations with stable IDs. Keep the existing vault link. Distinguish empty, pending, success, duplicate, invalid, unavailable and stale cases. Cover all rows with bounded queries and pagination. No new personal data fields.
- [ ] Verify current identity and Record authority server-side on every read and mutation including direct links. Use scoped user-session reads with explicit company filters, core schemas and the authorized T26 RPCs with exact updated_at. Keep names out of URLs and logs. Exercise denied cases, cross-company and stale updates.
- [ ] Test with a keyboard and mobile viewport. Add real browser coverage with synthetic fixtures on the existing disposable Auth runner. Preserve shared shell behavior. Follow DESIGN.md and SECURITY.md section 5. Run frozen install, lint, typecheck, unit and browser tests. No models, real company or personal data, secret output or hosted database access.

## Log

- todo — Split directory views and edits from T19 using the approved T03 and T26 contracts.

- in_progress — Executor assigned the directory and its isolated browser tests. The Record view is the only active UI task.

- in_progress — Resumed executor with staged directory UI. Retry the startup timeout with exclusive access for isolated browser verification.

- in_progress — Lint, typecheck and 440 unit tests passed. Two local runs timed out while loading the existing signed-out page within 30 seconds. Run all browser stages with a longer CLI limit and keep the committed checks unchanged.

- in_review — PR #45 at d9096c2. Independent review assigned. All 47 browser checks passed locally across separate stages with a longer production startup allowance. Hosted CI runs with the repository defaults.

- changes_requested — Round 1. First fix executor assigned to bind stale drafts to the original version and company and add same-link refresh coverage. T44 owns PostgreSQL duplicate-name redaction. Integrate T44 before the next full independent review.

- in_review — PR #45 at 96d7da9. Stale draft fix passed all four production directory scenarios. Review round 2 queued after integrating T44 to verify both blockers on one branch.

- in_review — PR #45 at ee6a7e2. Integrated the approved T44 diagnostic fix. Fresh second review assigned to verify the original version binding, duplicate errors and all browser stages.

- changes_requested — Round 2. Stale revisions and T44 duplicate handling verified. All 47 browser checks and hosted run 49076899537 passed. Second fix queued to request UTC for all directory queries and saves, preserving microseconds.

- changes_requested — Second fix assigned. I confirmed the GET and committed save_person failure through PostgreSQL 17.12 and PostgREST v16.6 in isolation with America/Los_Angeles. Both responses validated with Prefer timezone=UTC.

- in_review — PR #45 at 9806bd8. Fresh third review assigned to the complete directory change with UTC preferences. All 47 browser checks passed after one retry of the production suite for a slow save assertion.

- in_review — APPROVE. Hosted run 49087702890 passed. Independent checks passed 625 unit and all 47 browser tests with local timing allowances. Separate database and SDK probes confirmed safe duplicate diagnostics and exact UTC revisions.

- done — PR #45 squash-merged. T46 and T19 consume the directory. T55 preserves both Record actions.
