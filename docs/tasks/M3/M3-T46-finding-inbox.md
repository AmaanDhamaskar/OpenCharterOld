# M3-T46 List and dismiss current workspace findings

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T46-finding-inbox |
| Base | milestone/M3 |
| Depends on | T32, T35, T37, T38, T45, T89, T97 |
| Requirements | AG-3, AG-4, AG-9, ROLE-4 |
| Security-sensitive | yes |

## Goal

Surface both scheduled and event-driven findings in authorized inboxes without leaking inaccessible facts.

## Scope

apps/web workspace inbox findings using T97 server helpers, browser and unit tests plus docs/finding-inbox.md and the deployment note in docs/finding-server.md. Preserve existing approval navigation. No rule engine changes.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Use scoped pagination. Show evidence with authorized links, deadline when known, severity, next step, source and last detection. Dismiss the exact fact version only, refresh on change and handle removed sources or expired access. Keep explanations separate from facts and inert. Ensure keyboard, compact and reduced motion behavior.
- [ ] Exercise real event and schedule paths, duplicate suppression, dismissal that survives rerun, changed facts, operator and privilege isolation, stale links and direct route denial. Verify a dismissal cannot approve an effect.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Expose sweep output without turning suggestions into actions.

- todo — Also depends on M3-T89. Use T89 for authorized pages and exact dismissal.

- todo — Also depends on M3-T97. Use the verified T97 server operations and preserve their authorization and recovery rules.

- todo — T46 owns accessible findings navigation, user controls and integrated browser coverage.

- todo — Document the normal Supabase Data API commit mode required for independent dismissal confirmation as requested in T97 review.

- in_progress — Use T97 for scoped findings and exact dismissal. Exercise the T38 poller in isolated browser tests and preserve approval navigation.

- in_progress — T97 and T89 have no reason field. Require explicit choice before server dismissal and document confirmation behavior. T136 will bind that choice to the database audit.

- in_review — PR #376 at 0f0740b. Hosted run 51788508765 passed. Independent review assigned. Scheduled and targeted sweep findings, dismissal, version changes and scoped evidence exercised through the browser. T136 handles reason persistence.

- changes_requested — Round 1 on PR #376. Equity links land on the dashboard without identifying the cited transaction. The inbox next-page control lacks coverage.

- changes_requested — Fix 1 assigned at 0f0740b. Link to the exact posted Equity source under current authority. Test browser source navigation, paging forward and refreshing to the first page.

- in_review — PR #376 at 8d59411. Hosted run 51792797159 passed. Independent review assigned. Round 2 covers exact posted transaction navigation and denial, next page and refresh with 26 findings.

- changes_requested — Round 2 on PR #376. Attempt 3 failed on an exact singleton target and attempt 4 passed unchanged. The shared poller company permits T45 writes to join the event batch.

- changes_requested — Fix 2 assigned at 8d59411. Isolate the sweep test from concurrent writes to its fixture company and check typed target membership, preserving the scheduled and targeted distinction.

- in_review — PR #376 at d37240a. Hosted run 51799917756 passed. Independent review assigned. Round 3 isolates the shared poller fixture and checks typed target membership in the batch.

- in_review — APPROVE. Hosted run 51799917756 passed. Round 3 approved. Both sweeps, exact Equity and Compliance links, paging, privilege denial and dismissal across changed facts passed in the isolated browser suite.

- done — PR #376 squash-merged at 8747983. Round 3 approved. Both sweeps, exact Equity and Compliance links, paging, privilege denial and dismissal across changed facts passed in the isolated browser suite.
