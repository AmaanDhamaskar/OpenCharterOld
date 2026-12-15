# M2-T113 Create native restricted stock vesting terms and verify issuance replay

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T113-stock-vesting-setup |
| Base | milestone/M2 |
| Depends on | T15, T18, T64, T69, T89, T109, T111 |
| Requirements | EQ-1, EQ-2, EQ-3, EQ-4, EQ-7 |
| Security-sensitive | yes |

## Goal

Support a native restricted stock grant starting with an empty company. OCF stock uses a v1 vesting_terms_id. T109 currently builds the v2 statements used by option templates.

## Scope

Extend apps/web/lib/equity/setup-builders and its docs, and add integration tests with T111 and T69. Permit one narrowly exported helper in packages/equity and focused tests to reuse the existing grant-independent vesting graph and date validation. Coordinate the package API after T31. No new engine math, UI, SQL or network.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Accept strict bounded native OCF v1 condition terms for a start and explicit time-based vesting with a cliff and subsequent installments. Use only the supported pinned conditions. Preserve supplied IDs, quantities, schedule choices, order and rounding. Reject ambiguous versions, missing or conflicting condition references and unsupported shapes. Retain T109 v2 support.
- [ ] Build a fictional issuer, stakeholder, class and v1 terms using T109. Use the posted setup to build a T111 RSA and replay it through T69. Verify exact restriction evidence and dated vesting with a start event and cliff. Verify version mismatches fail, the v2 option path still works, and all inputs remain unchanged. Document the T32 and T33 handoff.
- [ ] Use the existing packages/equity replay date constraints for all grant-independent dependencies before emitting v1 setup bytes, preserving unresolved grant-specific dates. A June 30 anchor followed by two 20-day installments must reject a July 31 successor and accept August 9. Cover monthly dependencies as well. Keep arithmetic and calendar calculations inside packages/equity and preserve earlier regressions.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T111 RSA needs legacy conditions. T109 creates v2 option templates. Exercise the full native path for both.

- in_progress — Assigned native v1 terms and restricted stock integration tests through T109, T111 and T69. Use existing package APIs while T40 owns exports.

- in_review — PR #200 at 9a24203. Hosted run 49506155312 passed. Fresh independent review assigned.

- changes_requested — Round 1 requires grant-independent vesting graph checks and aggregate installment and monthly duration boundary tests.

- changes_requested — Fix 1 assigned on 9a24203. Reject unsupported start anchors and ambiguous remainders. Keep arithmetic in packages/equity.

- in_review — PR #200 at f351146. Hosted run 49509630215 passed. Independent review 2 assigned for dependency graph validation and schedule limits.

- changes_requested — Round 2 confirmed both prior fixes. Queued the contradictory fixed-date prerequisites regression for fix 2.

- changes_requested — Fix 2 assigned on f351146. Reject contradictory fixed-date dependencies before proposal and verify both directions and indirect dependencies.

- in_review — PR #200 at 4d99ac4. Hosted run 49514668897 passed. Independent review 3 assigned. Check fixed-date prerequisites, transitive ordering and both prior rounds.

- changes_requested — Review 3. Orchestrator decision after reading the full diff — The direct date comparison skips elapsed time through a relative schedule. Reuse the engine’s bounded vesting date validator so that setup and replay agree. An API change must wait for T31. Queue revision 4 until then.

- changes_requested — Revised task assigned at 4d99ac4 after T31. Reuse engine date range validation through the validation entry. No calendar arithmetic in web code.

- in_review — PR #200 at 8dc91fa. Hosted run 49531803638 passed. Fresh review 4 assigned. Verify v1 terms and shared graph constraints on relative dates, including cliffs and monthly date boundaries.

- in_review — APPROVE. Hosted run 49531803638 passed. Round 4 verified v1 date bounds and 19-share RSA vesting 9, 5, 5. The seven-share v2 option still vests 3 then 4.

- done — PR #200 squash-merged at 98666c1. Round 4 verified v1 date bounds and 19-share RSA vesting 9, 5, 5. The seven-share v2 option still vests 3 then 4.
