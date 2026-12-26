# M3-T126 Match closure journal outcomes to current action receipts

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T126-history-receipt-checks |
| Base | milestone/M3 |
| Depends on | T92, T104, T105, T123, T124 |
| Requirements | AG-5, AG-9, ROLE-4 |
| Security-sensitive | yes |

## Goal

Give T106 a private validator for the T123 response and the authenticated T124 closure history, including independently processed replacements.

## Scope

apps/worker/src/agent/history/actions, focused tests and docs/agent-history-actions.md. No routes, migrations, browser changes, shared APIs or worker transport changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Derive the exact T123 lookup from the trusted registration, verified viewer and recovered root. Use an injected bounded RPC call for T106 to supply. Strictly validate the returned chain, root proposal, timestamps, evidence, edit links, decision and review identities and continuation jobs. Check every saved graph decision, outcome and replacement against its matching current receipt. Require exact T26 execution evidence and incremented revision before showing execution. Separate committed actions from graph progress and job status.
- [ ] Handle paused, edited, rejected, expired, cancelled and executed outcomes, including a replacement processed ahead of the original. Withhold inconsistent or incomplete evidence. Return a bounded private result to T106. No session IDs, lease secrets, raw graph state or permission to act.
- [ ] Test valid chains and boundaries, unrelated tenants, broken links, swapped evidence, mismatched outcomes, duplicate IDs, forged receipts, malformed replies, late expiry and cancellation. Document how to recheck before release.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate receipt validation from the authenticated transport in T106.

- in_progress — Validate the T123 chain against T124 root and replacement evidence. Keep transport and final release in T106.

- in_review — PR #365 at 7ee70ac. Hosted run 51749113762 passed. Independent review assigned. Verify current status, edit links, independent outcomes and exact execution receipts.

- changes_requested — Round 1 on PR #365. Require cancellation evidence and authenticated outcomes for every succeeded job.

- changes_requested — Fix 1 assigned at 7ee70ac. Check T123 status consistency and T92 settlement against the recovered snapshot. Test root and replacement cases.

- in_review — PR #365 at 2d9de79. Hosted run 51752776348 passed. Independent review assigned. Recheck cancellation, authenticated outcome and graph completion rules.

- in_review — APPROVE. Hosted run 51752776348 passed. Round 2 approved. Verified authenticated continuation outcomes, cancellation and replacements that finish before the original action.

- done — PR #365 squash-merged at 6108e2d. Round 2 approved. Verified authenticated continuation outcomes, cancellation and replacements that finish before the original action.
