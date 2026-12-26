# M3-T12 Link the agent package into the private worker

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T12-agent-worker-link |
| Base | milestone/M3 |
| Depends on | T01, T04 |
| Requirements | AG-1, AG-6, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Make the Node agent runtime consumable by the worker and guard its server-only dependency boundary.

## Scope

apps/worker/package.json, packages/agent manifest and minimal Node entry point, pnpm-lock.yaml, boundary tests under scripts and docs/agent-packaging.md. No model adapters, tools or worker startup changes.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Apply the boundary to literal module references in the scanned application sources. Explicitly deny unsupported package-local # imports and paths through node_modules or resolve them to enforce the same rules. Reject alternate filesystem paths that bypass package exports. Cover a mapped provider re-export and a worker import through its actual installed agent link. Preserve valid normal package imports.
- [ ] Document the supported import forms and limits of the static check. It guards the repository conventions. It cannot sandbox arbitrary executable code. Preserve all prior regressions and keep the change confined to the guard, tests and documentation.
- [ ] Wire workspace links for worker to agent and any missing links needed for core grants and equity server reads. Preserve the frozen lockfile and Node 24 resolution. Make the server-only boundary testable from source and package exports. Keep provider dependencies isolated under packages/agent/src/models and the web client free of the agent runtime and server credentials.
- [ ] Exercise the installed package through the worker with offline Node and type checks. Test disallowed client and provider imports including alternative entry points and re-exports. Keep imports side-effect free with unconfigured and disabled deployments.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Wire the workspace before runtime integration.

- todo — Link the existing core package by workspace name. Its grant implementation in T02 changes no manifest or package name and is only needed when skills use the API.

- in_progress — Assigned worker and agent workspace links, frozen lockfile and import boundary tests. T06 only changes internal settings.

- in_progress — PR #251 at 2a85f1a passed CI. Executor reassigned to verify the result and complete its report after the restart.

- in_review — PR #251 at 2a85f1a. Hosted run 49657094360 passed. Independent review assigned. Verify the Node-only boundary, frozen workspace links and provider import tests.

- changes_requested — Round 1 on PR #251. The import check misses provider SDKs installed under npm aliases.

- changes_requested — Fix 1 assigned at 2a85f1a. Resolve actual manifest aliases during source checks. Test scoped, unscoped, subpath and re-export cases inside and outside the models directory.

- in_review — PR #251 at 4bf7cd9. Hosted run 49662145286 passed. Independent review assigned. Round 2 checks the npm alias regression and worker import restrictions.

- changes_requested — Round 2 on PR #251. Root dependency aliases and pnpm workspace aliases can evade the provider and agent import checks.

- changes_requested — Fix 2 assigned at 4bf7cd9. Cover root and workspace aliases alongside local npm aliases. Also exercise the explicit LLM_ENABLED=0 switch.

- in_review — PR #251 at 2bba056. Hosted run 49665682969 passed. Independent review assigned. Round 3 checks package boundary rules, alias resolution and offline loading with the explicit disable switch.

- changes_requested — Round 3 on PR #251. Package-local import maps and direct paths through the installed agent link can bypass the static import checks.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I verified both gaps in the diff. Retain the working installation and require a bounded set of import forms that the source check understands. Reassign on PR #251 at 2bba056 and require fresh approval.

- in_review — PR #251 at 83a0ceb. Hosted run 49669998247 passed. Independent review assigned. Round 4 covers the rewritten static import criteria and prior findings.

- changes_requested — Round 4 on PR #251. The static guard misses literal bracket access to module.require and links in the source tree.

- changes_requested — Rewritten task fix 1 assigned at 83a0ceb. Cover both forms in the rewritten import guard with focused regression tests. Preserve the specific conventions and documented limits of static checks.

- in_review — PR #251 at bc02054. Hosted run 49673854202 passed. Independent review assigned. Round 5 checks literal bracket imports, symlink resolution and the package integration.

- in_review — APPROVE. Hosted run 49673854202 passed. Round 5 approved. Verified Node-only workspace links, offline startup and static import checks covering dependency aliases, literal calls and symlink resolution.

- done — PR #251 squash-merged at d048bcd. Round 5 approved. Verified Node-only workspace links, offline startup and static import checks covering dependency aliases, literal calls and symlink resolution.
