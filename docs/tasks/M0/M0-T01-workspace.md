# M0-T01 Workspace toolchain and runnable web and worker

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T01-workspace |
| Base | milestone/M0 |
| Depends on | none |
| Requirements | ADM-2, ADM-6 |
| Security-sensitive | no |

## Goal and acceptance criteria

A fresh clone installs with the pinned pnpm, starts Next App Router and a Node worker and exposes functioning health checks. Exercise each command in AGENTS.md section 5 where inputs exist. Provide runnable entry points for later database and eval suites without reporting missing suites as successful. Record stable Next, Supabase CLI/JS, LangChain and LangGraph versions and official sources. Set AGPL-3.0-or-later in every manifest. Disable framework and tool telemetry. Preserve existing docs formatting when configuring formatting checks. No secrets or model calls.

## Scope and permitted files

Root package, lockfile, pnpm workspace, Turbo, TypeScript/ESLint/Prettier/Vitest/Playwright configs, apps/web and apps/worker skeletons, scripts, baseline smoke tests, README development section and docs/decisions/0002-versions.md. Stay within this scope. Follow AGENTS.md and the cited product requirements.

## Verification

Run lint, typecheck and unit tests. Run database or browser tests for affected paths. Record any bootstrap dependency explicitly and repeat all checks with the integrated workspace before merge. Follow docs/SECURITY.md section 5 on sensitive tasks.

## Log

See [build status](../STATUS.md) and the task review for lifecycle evidence.

- in_progress — Executor dispatched

- in_review — PR opened. Bootstrap checks, browser smoke and fresh install passed at executor.

- changes_requested — Round 1: clean-clone worker shutdown aborts. Fix executor assigned on PR #4.

- in_review — Fix 1108912. Fresh round 2 reviewer assigned on PR #4.

- done — PR #4 squash-merged after round 2 approval.
