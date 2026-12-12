# M0-T18 Preserve keyboard progress after compact drawer navigation

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T18-drawer-tab |
| Base | milestone/M0 |
| Depends on | T06 and T12 |
| Requirements | ROLE-2, ADM-6 |
| Security-sensitive | no |

## Goal

The independent milestone reviewer observed the compact navigation check fail at packages/ui/e2e/components.spec.ts:631. After the Counsel workspace receives focus via a fragment link, pressing Tab should move to Filter requests. I found a deferred focus call in WorkspaceLayout's drawer close handler. Verify whether it reclaims focus after navigation.

## Scope

Limit to the shared WorkspaceLayout in packages/ui/src/records.tsx and its targeted browser tests and fixtures. No changes to other components, auth, database, shell routes or global test runner configuration.

## Acceptance criteria

- Reproduce or isolate the timing issue with a controlled delayed callback or equivalent deterministic regression. Preserve keyboard focus on the user's next target when Tab has already moved past the destination. Retain fragment navigation, Escape, outside click, viewport breakpoint restoration, normal and reduced-motion behavior.
- Keep the original end assertions. No arbitrary sleeps, retries or weakening of coverage. If it is solely a test timing issue, demonstrate why and change only the test.
- Run frozen install, lint, typecheck, unit and full component browser suite. Repeat the affected case at least twenty times with retries off. The orchestrator will also rerun the full integrated browser suite.

## Log

- in_progress — Executor assigned after the milestone browser run failed at the first Tab following fragment navigation. Isolate the cause and protect existing focus restoration.

- in_review — PR #17. Fresh reviewer assigned after the executor reproduced the deferred focus issue and passed 20 repetitions each of the original and new tests.

- in_review — APPROVE. Baseline failed the new regression. The original layout and new case each passed 20 times on the fix. Hosted run 49034679342 passed.

- done — PR #17 squash-merged after independent review. Repeat the complete integrated suite after the access changes.
