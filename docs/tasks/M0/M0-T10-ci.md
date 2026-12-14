# M0-T10 Continuous verification

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T10-ci |
| Base | milestone/M0 |
| Depends on | T01, T02, T03 for integrated verification |
| Requirements | ADM-2, ADM-5, ROLE-3, INV-3 |
| Security-sensitive | yes |

## Goal and acceptance criteria

Run frozen install, lint, typecheck, unit, real database/RLS tests with local Supabase, e2e, investor validator/self-tests, secret scanning and dependency licence checks. Exercise failure detection, version pins and least-privilege CI permissions. Work with existing investor CI. No live keys or model calls.

## Scope and permitted files

.github/workflows and CI helper scripts, dependency/license policies and verification documentation. Stay within this scope. Follow AGENTS.md and the cited product requirements.

## Verification

Run lint, typecheck and unit tests. Run database or browser tests for affected paths. Record any bootstrap dependency explicitly and repeat all checks with the integrated workspace before merge. Follow docs/SECURITY.md section 5 on sensitive tasks.

## Log

See [build status](../STATUS.md) and the task review for lifecycle evidence.

- in_progress — Executor can implement workflow against committed T01, T02 and T03 contracts.

- in_review — CI implementation committed at 3893e8d. Fresh reviewer assigned; hosted gate needs integrated foundation.

- in_review — APPROVE. PR #6 investor and secret jobs green; rerun workspace job with T03 integrated.

- in_review — APPROVE. Hosted run 46888131914 passed install, licence, lint, typecheck, unit, investor and secrets. Supabase startup succeeded. DB step awaits T03 runner on base.

- in_review — APPROVE. PR #6 updated to dce8cd4 with the integrated T03 and T11 database runners. Waiting for hosted verification.

- in_review — Hosted run 49022316429 passed the Supabase and role suites, both smoke checks, investor and secrets jobs. One of 24 UI scenarios failed in the keyboard select. T13 owns the fix. Rerun PR #6 after T13 merges.

- in_review — APPROVE. PR #6 updated to 923c901 with the approved T13 keyboard test plus T03 and T11 database runners. Waiting for hosted verification.

- in_review — Run 49023799045 passed 214 unit tests, licence, investor and secret checks. Supabase startup failed before DB or browser tests. The prior run on the same configuration started successfully. Requested a retry of the failed workspace job only.

- in_review — Run 49023799045 retry started Supabase and passed RLS, smoke and keyboard selection. The remaining failure was Dismiss notification focus at line 210. PR #14 is already in independent review for this reproduction.

- in_review — APPROVE. PR #6 updated to ac62cf1 with both keyboard corrections (T13 and T14) and the T03/T11 database runners. Waiting for hosted verification.

- in_review — APPROVE. Hosted run 49024566266 passed workspace, investor validation and secrets with both keyboard fixes, real migrations, role checks and browser tests.

- done — PR #6 squash-merged after hosted run 49024566266 passed all jobs. Keep the auth MIT-0 integration and inspect CI again on the combined milestone.
