# M2-T36 Present vesting, equity pools and grant review

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T36-plans-and-grants |
| Base | milestone/M2 |
| Depends on | T18, T19, T21, T35 |
| Requirements | EQ-6, EQ-7, EQ-8, EQ-9 |
| Security-sensitive | yes |

## Goal

Give an authorized user an evidence-backed view of the plan and each grant.

## Scope

Web Equity grant and plan pages, links, tests and docs/grants.md only.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Show pool amendments, reserves, returns and balance, grants by person and plan, cliffs, acceleration, vesting to date, outstanding obligations and source information. Flag missing valuation and restricted stock follow-up without giving legal advice. Preserve access constraints and use existing engine results.
- [ ] Test a pool adjustment and a grant with an acceleration, timeline boundaries, missing or denied sources, narrow keyboard navigation and unauthorized direct access.
- [ ] Present contingent v2 starts as pending. Show dated current restricted-stock positions with holder, quantities, vesting, origin linkage and available movement evidence. Use the existing current replay, preserve unresolved or mixed allocations explicitly and avoid double counting. Verify a contingent award and positions before and after transfer.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T18, T19, T21, T35.

- in_progress — Assigned the separate /equity/grants route with access-checked plan, vesting and evidence details. Use T35 as the dashboard reference and link back. T133 owns the dashboard link to grants. No shared shell changes.

- in_review — PR #222 at 206bf21. Hosted run 49551173270 passed. Independent review assigned for pool and grant balances, vesting, evidence links and denial after losing access.

- changes_requested — Round 1 requested fixed-date vesting, dated successor holders and original-only restricted stock cards. First fix queued.

- changes_requested — First fix assigned at 206bf21. Show absolute vesting dates and distinguish original grantees, successor positions and replacement certificates using the existing replay.

- in_review — PR #222 at 52eee56. Hosted run 49559675547 passed. Round 2 assigned to check dated vesting installments, transfer recipients and restricted-stock original classification.

- changes_requested — Round 2 requires clear schedule semantics after expiry, successor transfer evidence and dated pending settlements for transferees.

- changes_requested — Fix 2 assigned at 52eee56. Cover each dated transition, preserve the original terms and distinguish the current rights and obligations.

- in_review — PR #222 at a86ccb9. Hosted run 49564313507 passed. Round 3 assigned for expiry, delayed settlement to a transferee and the exact transfer evidence version.

- changes_requested — Review 3. Orchestrator decision after reading the full diff — The disclosure prints a reserved v2 marker as a real start date. The original lot card uses beforeMovements alone, omitting the dated current stock that T89 already supplies. Keep one original card per grant and add a separate view of current restricted positions without allocating ambiguous shares.

- changes_requested — Revised task assigned on PR #222 at a86ccb9. Use the confirmed stock replay and explicit pending commencement. Keep original grant cards, dated positions and evidence distinct.

- in_review — PR #222 at 42613fa. Hosted run 49569122665 passed. Fresh review round 4 assigned for pending v2 commencements, current restricted positions and unresolved origin and vesting allocations.

- in_review — APPROVE. Hosted run 49569122665 passed. Verified pool balances of 25, 35 and 55 shares, two vested and three unvested after transfer, pending commencement, unresolved allocations and direct denial after scope withdrawal.

- done — PR #222 squash-merged at b84ea52. Verified pool balances of 25, 35 and 55 shares, two vested and three unvested after transfer, pending commencement, unresolved allocations and direct denial after scope withdrawal.
