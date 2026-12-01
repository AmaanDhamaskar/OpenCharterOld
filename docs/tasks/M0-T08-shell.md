# M0-T08 Application shell and scoped workspaces

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | todo |
| Branch | task/M0-T08-shell |
| Base | milestone/M0 |
| Depends on | T01, T05, T06, T07 |
| Requirements | ROLE-1, ROLE-2, ROLE-3, ROLE-4, ADM-6 |
| Security-sensitive | yes |

## Goal and acceptance criteria

Provide adaptive sidebar and toolbar, keyboard palette, accessible empty-state workspaces, inbox, vault, settings and paired operator views. Bind session scope to route entry; direct URLs must enforce policy. Browser-test desktop/mobile, all-role navigation and denied routes with fictional fixtures.

## Scope and permitted files

apps/web layouts, route pages and Playwright tests; packages/ui integration. Stay within this scope. Follow AGENTS.md and the cited product requirements.

## Verification

Run lint, typecheck and unit tests. Run database or browser tests for affected paths. Record any bootstrap dependency explicitly and repeat all checks with the integrated workspace before merge. Follow docs/SECURITY.md section 5 on sensitive tasks.

## Log

See [build status](STATUS.md) and the task review for lifecycle evidence.
