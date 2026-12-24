# M3-T100 Bind an approval receipt to original and replacement evidence

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T100-approval-snapshot |
| Base | milestone/M3 |
| Depends on | T14, T76, T89 |
| Requirements | AG-5, AG-6, AG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Verify an exact reviewed proposal and its committed outcome even after an edited replacement is decided or expires.

## Scope

Migration 04820, isolated rollback tests and docs/agent-inbox-reads.md. Reuse T76 checks. Add a narrow authenticated receipt operation without changing existing signatures or prior migrations. No browser changes, worker privileges or new decision path.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind the complete immutable T14 proposal, reviewer grant and action review to the authorized T76 outcome in one snapshot. Include exact eligible replacement evidence and parent binding on edits even after independent decisions, execution or expiry. Enforce the same live administrator, session, company, grant, optional decision identity and current evidence eligibility. Never disclose withdrawn, privileged or foreign evidence or enable a decision through a receipt.
- [ ] Prove full snapshot identity and exact recovery after approval, execution, rejection, edit then separate rejection, and expiry. Test wrong review, session and decision, revoked membership, every unauthorized role including service, cross-company operations and withdrawn original or replacement evidence. Preserve T76 tests and generic unavailable responses.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T44 review exposed missing authoritative evidence after proposals leave the pending list. Run after 04810 and before T55. Unblocks T44 fix 1.

- in_progress — Migration 04820. Address the T44 review gap through a new immutable proposal and outcome projection with exact eligible edited evidence. Keep current T76 access rules.

- in_review — PR #317 at 73618e8. Hosted run 51589409263 passed. Independent review assigned. Verify exact proposal and historical edited evidence under current admin and grant, even after independent replacement decision.

- changes_requested — Round 1 on PR #317. Confirmed the isolated inbox race harness stops before 04820.

- changes_requested — Fix 1 assigned at 73618e8. Run inbox races through 04820. Exercise both legacy outcome and complete receipt against rollback, overlapping commit and execution. Keep other suites intact and serialize harness changes before T90.

- in_review — PR #317 at 825087f. Hosted run 51593248196 passed. Independent review assigned. Round 2 checks full and legacy receipts under separate-session rollback, commit overlap and execution after 04820.

- in_review — APPROVE. Hosted run 51593248196 passed. Round 2 approved. Migration 04820 returns the exact original review, decision and eligible edit evidence. Both receipt paths verified across transaction boundaries.

- done — PR #317 squash-merged at d807408. Round 2 approved. Migration 04820 returns the exact original review, decision and eligible edit evidence. Both receipt paths verified across transaction boundaries.
