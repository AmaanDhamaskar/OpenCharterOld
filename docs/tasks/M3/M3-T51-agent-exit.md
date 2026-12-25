# M3-T51 Demonstrate the Agent core exit test and deployment boundaries

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T51-agent-exit |
| Base | milestone/M3 |
| Depends on | T16, T38, T43, T45, T46, T47, T48, T49, T50, T70, T73, T90, T103, T109, T122, T129, T136 |
| Requirements | AG-1, AG-2, AG-3, AG-4, AG-5, AG-6, AG-7, AG-8, AG-9, EQ-14, EQ-16 |
| Security-sensitive | yes |

## Goal

Supply one reproducible verification of the integrated Agent core from a clean checkout.

## Scope

Targeted integrated test fixtures, exit walkthroughs and docs/DEMO.md, docs/ARCHITECTURE.md the safe defaults in `.env.example` and decision 0026 on agent integration. No feature changes, real providers or credentials.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Exercise an approved closure twice via the actual worker and verify one obligation revision, event, audit and receipt. Directly invoke pending, rejected and expired actions and prove no state change. Verify revoked authority and independent company isolation. Ask for the Lumen cap table in the authenticated app and follow a correct citation. Confirm untrusted content cannot trigger effects.
- [ ] Run offline injection evaluations, isolated database and browser checks, both scheduled and targeted sweeps, dismissal and a draft confirmation. Document setup, expected results, limitations, deploy switches and recovery. Reconcile architecture and design decisions with actual implementation. Flag unresolved drift for separate fixes and leave the independent security audit to the orchestrator.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Repeat the exit evidence on the integrated head during milestone review.

- todo — Also depends on M3-T70. Runs 49704141062 and 49711242237 both failed at the persisted holdings test line 536 when navigation destroyed the context of page.evaluate. The first later passed unchanged. Isolate this repeated browser failure before M3 exit.

- todo — Also depends on M3-T73. Verify overlapping schedule and event transactions after both producers land.

- todo — Also depends on M3-T90. Confirm the concurrent filing and dismissal evidence.

- todo — Also depends on M3-T103. Require current journal concurrency checks in the exit suite.

- todo — Also depends on M3-T109. Verify synchronized mixed reservations against the updated accounting functions.

- todo — Document reconciliation for active runs when the final replacement expires or the last sibling is canceled after T107 intermediate settlement. Include safe inspection of immutable decisions and receipts. Never recommend replaying effects. Retain the integrated exit checks and repeat them at milestone review.

- todo — Also depends on M3-T122. Verify the deployed worker never relies on direct key table access.

- todo — Also depends on M3-T129. Verify the Equity review and decision worker together under valid full-scale key versions.

- todo — Also depends on M3-T136. Verify the T46 dismissal reason is required and bound to the audited finding version.

- todo — Document T131 and T135 activation alongside the other M3 switches, with safe defaults. Explain gateway checks, logging restrictions, opt-in providers, recovery and the distinct interactive and polled worker paths.

- in_progress — Prove the integrated exit with real worker retries, denials and cited browser output. Reconcile deployment and architecture in decision 0026.

- in_review — PR #382 at 2f874e2. Hosted run 51817740619 passed. Independent review assigned. Check the production executor retry and direct denials with all migrations installed. Verify safe activation and recovery.

- changes_requested — Round 1 on PR #382. The deployment steps require an authorized history check before configuring the necessary gateway attestation.

- changes_requested — Fix 1 assigned at 2f874e2. Correct the order of gateway probes, configuration, restarts and route checks for activation and changes. Match the dismissal label.

- in_review — PR #382 at 4f755ea. Hosted run 51821525493 passed. Independent review assigned. Round 2 verifies the updated isolation, restart and deployment sequence and exact dismissal label.

- in_review — APPROVE. Hosted run 51821525493 passed. Round 2 approved. Two worker calls, one closure and receipt. Pending, rejected, expired, revoked and wrong-company calls left state unchanged. Verified activation order and recovery.

- done — PR #382 squash-merged at ed736c1. Round 2 approved. Two worker calls, one closure and receipt. Pending, rejected, expired, revoked and wrong-company calls left state unchanged. Verified activation order and recovery.
