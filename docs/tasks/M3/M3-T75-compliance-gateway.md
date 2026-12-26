# M3-T75 Verify interactive Compliance facts through the disposable gateway

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T75-compliance-gateway |
| Base | milestone/M3 |
| Depends on | T36, T69 |
| Requirements | AG-1, AG-2, AG-6, REC-7, ROLE-4 |
| Security-sensitive | yes |

## Goal

Exercise T36 and the T65 two-pass obligation reader with real Auth, the gateway, RLS and a live interactive run in the isolated stack.

## Scope

Existing disposable Supabase integration suite, synthetic fixtures, docs/agent-compliance-reader.md. No migrations, changes to production readers or access grants.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the actual reader and an authenticated synthetic account against the disposable local Supabase instance. Verify exact current source, revision, count acknowledgement and chronology over a page boundary, partial coverage, empty result, stale selection, foreign-company exclusion and grant loss before release. Verify only authorized facts are citable and no document access is implied.
- [ ] Prove the test executes in hosted CI. Preserve all earlier isolated checks. Never log session material, endpoints with private data, source text or response bodies. Report any gateway incompatibility for separate resolution before activation.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Give T36’s real gateway exercise its own test change after T69. T36 owns worker composition, T75 verifies real pagination and authority.

- in_progress — Exercise the real T36 Compliance reader through the disposable authenticated gateway in hosted tests. Preserve existing browser and gateway checks.

- in_review — PR #297 at 9b0cf51. Hosted run 51531314710 passed. Independent review assigned. The disposable Auth and PostgREST gateway accepted both passes. The reader withheld facts after mid-request scope revocation.

- changes_requested — Round 1 on PR #297. Fixture IDs match due date order, masking ID-only sorting.

- changes_requested — Fix 1 assigned at 9b0cf51. Make ID order disagree with chronology in both full and partial pages. Preserve the tied deadline across the first boundary and its correct ID order.

- in_review — PR #297 at 59adfe1. Hosted run 51534766987 passed. Independent review assigned. Round 2 covers the revised chronology fixture with the earliest deadline last by ID and a tie over the page boundary.

- in_review — APPROVE. Hosted run 51534766987 passed. Round 2 approved. Verified the real gateway, chronology and exact counts across pages, stale and foreign rows, and zero facts released after authority loss.

- done — PR #297 squash-merged at 87c4728. Round 2 approved. Verified the real gateway, chronology and exact counts across pages, stale and foreign rows, and zero facts released after authority loss.
