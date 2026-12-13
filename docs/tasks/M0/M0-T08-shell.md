# M0-T08 Application shell and scoped workspaces

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T08-shell |
| Base | milestone/M0 |
| Depends on | T01 and T05, plus T06 and T07 for final integration |
| Requirements | ROLE-1, ROLE-2, ROLE-3, ROLE-4, ADM-6 |
| Security-sensitive | yes |

## Goal and acceptance criteria

Provide adaptive sidebar and toolbar, keyboard palette, accessible empty-state workspaces, inbox, vault, settings and paired operator views. Bind session scope to route entry; direct URLs must enforce policy. Browser-test desktop/mobile, all-role navigation and denied routes with fictional fixtures.

## Scope and permitted files

apps/web layouts, route pages and Playwright tests; packages/ui integration. Stay within this scope. Follow AGENTS.md and the cited product requirements.

## Verification

Run lint, typecheck and unit tests. Run database or browser tests for affected paths. Record any bootstrap dependency explicitly and repeat all checks with the integrated workspace before merge. Follow docs/SECURITY.md section 5 on sensitive tasks.

## Log

See [build status](../STATUS.md) and the task review for lifecycle evidence.

- in_progress — Implement scoped shell against the T06 component API and T07 server session contract. T07 owns sign-in, callback, access administration and the session helper. T08 owns the authenticated shell, normal workspace routes and navigation. Integrate and run real browser checks before review.

- in_progress — Reassigned after the 12 December Cloud replacement. Recover from the task contract and verify the real browser entry points against local Supabase.

- in_review — PR #9 at 089f39a. Fresh review on the T03/T06/T07 integration with the generated lockfile. Nine workspace scenarios passed against a production build.

- changes_requested — PR #9 round 1. Avoid the reserved demo company name and keep the panel open across sidebar and breadcrumb navigation. Fix executor assigned.

- in_review — PR #9 at 560add9. Independent round 2 assigned. Isolated checks covered the desktop sidebar, mobile drawer, breadcrumb links and reserved name.

- in_review — APPROVE. Twelve browser checks passed and first-time seeding succeeded after the suite. Hold PR #9 for T07, combined manifest and frozen lockfile checks.

- in_review — Approved shell integrated with the merged T07 branch. All 14 authentication and workspace scenarios passed in the combined production rehearsal. Hosted and local checks on the final merge are running.

- done — PR #9 squash-merged with T07. Hosted run 49029760560 passed, as did 40 local browser checks and 14 production browser scenarios.
