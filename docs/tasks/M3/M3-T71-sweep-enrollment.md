# M3-T71 Authorize workspace sweep enrollment and pause

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T71-sweep-enrollment |
| Base | milestone/M3 |
| Depends on | T30, T68, T76 |
| Requirements | AG-3, AG-6, AG-9, AG-10 |
| Security-sensitive | yes |

## Goal

Give an admin explicit control over the first two detectors and a means of invalidating outstanding scheduled work.

## Scope

Migration 04655, rollback tests and docs/sweep-enrollment.md. No tick dispatch, change hooks, web work or new job claims.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Create company-scoped sweep_schedules with RLS policies tested for all operations and roles. Permit only active admins to explicitly enroll, pause and change cadence for supported workspace and detector pairs. Start disabled. Validate exact current authority, retain the enrollment grant, scope and version, and audit changes. Never store a session credential.
- [ ] Supply a private validation path for T31 and leased work to check the exact active enrollment, including after waits. Test forgery, cross-company isolation, revocation, suspension, re-enrollment, rescheduling, stale versions and denied direct writes. Document the authorized operator calls.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate schedule control and RLS from dispatch so the authority model receives its own review.

- todo — Also depends on M3-T76. T14 exposes review and decision calls only. T44 needs authorized enumeration and an independent committed receipt read. Serialize this migration before T71.

- in_progress — Migration 04655 assigned after T76. Verify administrative enrollment, cadence and invalidation under the exact current grant. Keep dispatch in T31.

- in_review — PR #298 at 1a1dfcb. Hosted run 51534946715 passed. Independent review assigned. Migration 04655 supports admin-approved enrollment, pause and reschedule. T83 now covers job authorization before T31 tick dispatch.

- in_review — APPROVE. Hosted run 51534946715 passed. Round 1 approved. Migration 04655 protects opt-in Equity and Compliance schedules. Admin approval and the exact version are required for enrollment, pause and cadence changes from 1 to 10,080 minutes.

- done — PR #298 squash-merged at 466b880. Round 1 approved. Migration 04655 protects opt-in Equity and Compliance schedules. Admin approval and the exact version are required for enrollment, pause and cadence changes from 1 to 10,080 minutes.
