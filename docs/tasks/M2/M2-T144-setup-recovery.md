# M2-T144 Keep Equity setup available after an inconclusive submission

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T144-setup-recovery |
| Base | milestone/M2 |
| Depends on | T32, T138 |
| Requirements | EQ-1, EQ-2, EQ-6, REC-1, REC-2 |
| Security-sensitive | yes |

## Goal

Let the original proposer check a saved setup request while working on a separate draft if its outcome cannot be confirmed.

## Scope

Only the Equity setup form, its private helpers and tests, and docs/equity-setup.md. Retain T138 authority checks. No API, backend, shared UI, issuance or lifecycle edits.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Provide a deliberate way to begin a separate blank proposal if a request never reached the server or a changed grant prevents receipt recovery. Preserve the original reference for later checks even after a new submission and reload. An inconclusive receipt cannot establish success or failure. Do not retry automatically or carry a previous proposal into a fresh one.
- [ ] Keep references scoped to their original company and user. Store only UUIDs with the existing tab lifetime. Test a lost request before dispatch in the browser, an independent second draft, retention of an unresolved reference, a changed grant, and the existing confirmed receipt after losing the response. Verify there are no duplicate proposals or requests to post.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Review of T33 identified a recovery state that can block a tab indefinitely. T32 shares this behavior. Keep its existing confirmed receipt checks.

- in_progress — Assigned setup-only changes to unblock new drafts after a lost request while retaining the earlier recovery reference. T33 fixes issuance independently.

- in_review — PR #238 at 423ccd0. Hosted run 49598004653 passed. Independent review assigned. Verify the original UUID survives a separate proposal and scope changes, without resubmission or duplicate posting.

- in_review — APPROVE. Hosted run 49598004653 passed. Round 1 approved. Setup retains unresolved references for separate status checks after a new proposal. Browser and database checks verified no duplicate submission after loss before dispatch or a grant change.

- done — PR #238 squash-merged at a659efd. Round 1 approved. Setup retains unresolved references for separate status checks after a new proposal. Browser and database checks verified no duplicate submission after loss before dispatch or a grant change.
