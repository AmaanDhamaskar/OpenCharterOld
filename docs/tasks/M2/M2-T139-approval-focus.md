# M2-T139 Verify keyboard focus before navigating the approval dialog

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T139-approval-focus |
| Base | milestone/M2 |
| Depends on | T29 |
| Requirements | AG-5, AG-6 |
| Security-sensitive | yes |

## Goal

Make the shared approval confirmation keyboard test reliable under load while preserving each safety assertion.

## Scope

Only the approval case in packages/ui/e2e/components.spec.ts. No product code, permissions, CI workflow, timeouts or fixture edits. Record the reason for the synchronization in a short test comment or the PR.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Inspect the failed focus assertion at line 269 in the independent PR #227 rerun (job 152599507627) and the existing component behavior. Verify the default safe focus when the confirmation is reopened after rejection, before advancing it via keyboard. Keep all existing deliberate approval, cancellation, rejection, server wait, keyboard and restoration checks. No sleeps, skips, retries, forced focus or weakened assertions.
- [ ] Run the real UI browser suite, including the approval case. If the failure instead reflects incorrect product focus handling, report the concrete behavior without hiding it behind a test adjustment.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — A documentation-only CI rerun failed when Tab immediately followed opening the confirmation. Verify the safe initial focus before Tab, including on repeated opens.

- in_progress — Assigned the focused Playwright check. Preserve the default Cancel focus and deliberate confirmation checks, including the pending server response.

- in_review — PR #230 at 9a7dab1. Hosted run 49563269061 passed. Independent review assigned for safe initial focus and deliberate approval. All 32 component checks passed.

- in_review — APPROVE. Hosted run 49563269061 passed. Both runs passed all 32 UI checks. Verified Cancel receives focus before Tab moves to approval on reopening. Deliberate approval and pending server checks remain in place.

- done — PR #230 squash-merged at cf1e5f2. Both runs passed all 32 UI checks. Verified Cancel receives focus before Tab moves to approval on reopening. Deliberate approval and pending server checks remain in place.
