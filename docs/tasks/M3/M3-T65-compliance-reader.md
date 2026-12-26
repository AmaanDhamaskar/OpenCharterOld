# M3-T65 Read verified manual obligations for interactive assistance

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T65-compliance-reader |
| Base | milestone/M3 |
| Depends on | T17, T34 |
| Requirements | AG-1, AG-2, AG-6, ROLE-4, REC-7 |
| Security-sensitive | yes |

## Goal

Load bounded, current manual obligation evidence within the verified interactive Compliance task.

## Scope

apps/worker/src/agent/readers/compliance and docs/agent-compliance-reader.md. No proposal, execution, obligation mutation, database migration or web import.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the original verified actor session, exact tenant and membership version and T02 Compliance read permission. Filter the RLS query by company and trusted selection, verify complete results or label partial coverage, and recheck authority, revision and status before release. Return only authorized typed facts with stable citations. Keep evidence page access separate.
- [ ] Use synthetic HTTP fixtures for current reads, pagination, changed authority, wrong task, stale and foreign revisions, denied or partial responses, cancellation and adversarial record text. Keep database and bearer details private. Document the worker contract for T36.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Give Compliance its own bounded reader before composing the Equity and vault tools.

- in_progress — Build the bounded manual-obligation reader for T36. Use only the live original grant, explicit company and current revision. Return verified facts or an explicit gap.

- in_review — PR #281 at fc1d4e2. Hosted run 49707870472 passed. Independent review assigned. Verify the actual Supabase contracts, pagination, exact revision, current authority and partial coverage.

- changes_requested — Round 1 on PR #281. Unacknowledged or estimated counts can label incomplete evidence complete.

- changes_requested — Fix 1 assigned at fc1d4e2. Require the exact PostgREST count acknowledgement on every page of both passes. Cover undercounts and absent, estimated and conflicting acknowledgements.

- in_review — PR #281 at 2d68ba9. Hosted run 49710773004 passed. Independent review assigned. Round 2 covers exact count acknowledgements in both passes, undercounts, denial behavior and grant checks.

- in_review — APPROVE. Hosted run 49710773004 passed. Round 2 approved. Exact page counts checked in both passes. T36 to verify the Compliance read through the gateway.

- done — PR #281 squash-merged at eaefa86. Round 2 approved. Exact page counts checked in both passes. T36 to verify the Compliance read through the gateway.
