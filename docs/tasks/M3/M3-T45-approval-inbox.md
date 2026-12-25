# M3-T45 Show and decide agent actions in the approvals inbox

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T45-approval-inbox |
| Base | milestone/M3 |
| Depends on | T29, T38, T43, T44, T122, T128 |
| Requirements | AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Let an administrator inspect, edit, reject and approve one exact proposal and see its subsequent execution status.

## Scope

apps/web workspace inbox approvals view, T128 evidence selection for edits, navigation and browser tests plus docs/approvals-inbox.md. No permission changes or direct execution.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Show the actor, effect, reviewed inputs and source versions with current scoped links. Use explicit separate accessible controls with server confirmation. Require fresh review after edits. Display pending, expiry and recovery accurately. Never optimistically claim success. Preserve secure history navigation and keyboard focus.
- [ ] Use the production graph and worker in isolated browser tests. Demonstrate deliberate proposal, reject, edit, separate approval, exactly one completion with receipt and evidence, denial for other roles and failed stale submissions. No real external effects.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Demonstrate the complete interactive approval boundary.

- todo — Also depends on M3-T122. The real decision poller requires the authorized T122 resolver.

- todo — Also depends on M3-T128. Exercise the T128 proposal in the complete walkthrough and reuse its evidence picker for edits.

- todo — T128 owns deliberate proposal submission. T45 owns inbox review, decisions, recovery and the full execution walkthrough.

- in_progress — Use T128 evidence selection and T44 committed receipts for inbox decisions. Exercise the production poller with the disposable browser fixture.

- in_review — PR #371 at e955008. Hosted run 51771366330 passed. Independent review assigned. Authenticated inbox and production poller demonstrated rejection, edit, separate approval and one execution with the selected version.

- changes_requested — Round 1 on PR #371. Expiry can precede receipt visibility, approval alone cannot prove a queued execution and empty older pages misstate the queue.

- changes_requested — Fix 1 assigned at e955008. Preserve read-only checks across expiry, show uncertainty until execution is confirmed and test the full-page boundary.

- in_review — PR #371 at b7effd0. Hosted run 51775559719 passed. Independent review assigned. Round 2 preserves receipt checks after expiry, avoids claims about worker status and covers the full-page boundary.

- changes_requested — Round 2 on PR #371. Retry reveals hidden details during a pending denial. Rendered expired-to-executed transition still needs coverage.

- changes_requested — Fix 2 assigned at b7effd0. Keep unavailable review details hidden pending authorized recovery and exercise delayed denial and receipt visibility after expiry in a rendered review.

- in_review — PR #371 at c020bfe. Hosted run 51779641510 passed. Independent review assigned. Round 3 verifies delayed denial after admin revocation and recovers an actual execution receipt from a simulated expired response.

- in_review — APPROVE. Hosted run 51779641510 passed. Round 3 approved. Verified delayed administrator denial and one execution with selected evidence. Receipt recovery includes a simulated expired response followed by the real result.

- done — PR #371 squash-merged at a514887. Round 3 approved. Verified delayed administrator denial and one execution with selected evidence. Receipt recovery includes a simulated expired response followed by the real result.
