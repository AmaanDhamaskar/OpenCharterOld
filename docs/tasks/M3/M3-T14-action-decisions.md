# M3-T14 Record exact human approval, rejection and edits

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T14-action-decisions |
| Base | milestone/M3 |
| Depends on | T13 |
| Requirements | AG-5, AG-6, AG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Bind a human administrator's explicit decision to exactly the proposed inputs and effect.

## Scope

Migration 04400, tests and docs/agent-decisions.md. No worker execution or generic administrative override.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Allow authorized review of current action details with evidence and authority. Require a verified active admin and exact current grant at decision time. Match a previously reviewed immutable action, obligation revision, evidence and expiry under lock. Bind actor and time to the decision and audit. Editing creates an independently reviewable pending replacement, invalidating the old proposal. Reject self-authorizing service calls and stale decisions.
- [ ] Check role and operation denial, RLS, wrong company or actor, admin revocation, blocked accounts, time boundaries, input substitution, double and conflicting decisions, replacement and expiry. No decision or edit completes an obligation.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Keep decisions separate from proposals and execution.

- in_progress — Exclusive migration 04400. Require deliberate human administrator review, immutable decisions and fresh binding checks. Edited proposals remain pending. No execution.

- in_review — PR #275 at cf93da8. Hosted run 49700288499 passed. Independent review assigned. Verify the exact evidence and decision binding, authority and retry handling, concurrent changes and RLS independent of grants and history triggers.

- in_review — APPROVE. Hosted run 49700288499 passed. Round 1 approved. Migration 04400 verifies administrator, grant, session and exact proposal. An evidence change requires another decision. Both immutable journals passed isolated RLS tests. T15 will clarify the documented stale retry response.

- done — PR #275 squash-merged at 73594fc. Round 1 approved. Migration 04400 verifies administrator, grant, session and exact proposal. An evidence change requires another decision. Both immutable journals passed isolated RLS tests. T15 will clarify the documented stale retry response.
